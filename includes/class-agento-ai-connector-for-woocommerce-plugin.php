<?php
namespace Agento\WooCommerce;

defined('ABSPATH') || exit;

final class Plugin {
    public const OPTION_KEY = 'agento_woocommerce_settings';
    public const ORDER_TRACKING_META = '_agento_shipping_tracking_code';
    private const BATCH_SIZE = 20;
    private static ?self $instance = null;
    private Api_Client $api;

    public static function instance(): self {
        return self::$instance ??= new self();
    }

    private function __construct() {
        $this->api = new Api_Client();
        new Widget_Controller($this->api);
        add_action('admin_menu', [$this, 'register_menu']);
        add_action('admin_enqueue_scripts', [$this, 'enqueue_admin_assets']);
        add_action('admin_post_agento_save_settings', [$this, 'save_settings']);
        add_action('admin_post_agento_sync_products', [$this, 'sync_products']);
        add_action('admin_post_agento_sync_all_products', [$this, 'start_all_products_sync']);
        add_filter('allowed_redirect_hosts', [$this, 'allow_portal_redirect']);
        add_action('admin_post_agento_test_connection', [$this, 'test_connection']);
        add_action('admin_post_agento_begin_oauth', [$this, 'begin_oauth']);
        add_action('admin_post_agento_sync_existing_orders', [$this, 'start_existing_order_sync']);
        add_action('admin_post_agento_mark_notification_read', [$this, 'mark_notification_read']);
        add_action('wp_ajax_agento_save_oauth_result', [$this, 'save_oauth_result']);
        add_action('wp_ajax_agento_historical_sync_status', [$this, 'historical_sync_status']);
        add_action('wp_ajax_agento_product_sync_status', [$this, 'product_sync_status']);
        add_action('woocommerce_admin_order_data_after_shipping_address', [$this, 'render_tracking_field']);
        add_action('woocommerce_process_shop_order_meta', [$this, 'save_tracking_field'], 10, 2);
        add_action('woocommerce_admin_process_shop_order_object', [$this, 'save_tracking_object']);
        add_action('woocommerce_checkout_create_order', [$this, 'capture_order_attribution']);
        add_action('woocommerce_store_api_checkout_update_order_from_request', [$this, 'capture_order_attribution']);
        add_action('woocommerce_order_status_processing', [$this, 'queue_order_sync'], 20, 2);
        add_action('woocommerce_order_status_completed', [$this, 'queue_order_sync'], 20, 2);
        add_action('agento_wc_send_order', [$this, 'send_order'], 10, 1);
        add_action('agento_wc_historical_order_batch', [$this, 'process_historical_order_batch'], 10, 1);
        add_action('agento_wc_all_products_batch', [$this, 'process_all_products_batch'], 10, 1);
        add_action('agento_wc_weekly_products', [$this, 'process_weekly_products']);
        if (!wp_next_scheduled('agento_wc_weekly_products')) {
            $site_offset = hexdec(substr(hash('sha256', strtolower(home_url('/'))), 0, 7)) % DAY_IN_SECONDS;
            wp_schedule_single_event(time() + HOUR_IN_SECONDS + $site_offset, 'agento_wc_weekly_products');
        }
        add_action('admin_notices', [$this, 'render_admin_notice']);
    }

    public function register_menu(): void {
        add_menu_page(
            __('Agento AI Connector for WooCommerce', 'agento-ai-connector-for-woocommerce'),
            __('Agento AI Connector for WooCommerce', 'agento-ai-connector-for-woocommerce'),
            'manage_woocommerce',
            'agento-ai-connector-for-woocommerce',
            [$this, 'render_admin_page'],
            AGENTO_WC_URL . 'assets/images/logo-menu.png',
            56
        );
    }

    public function enqueue_admin_assets(string $hook): void {
        if ($hook !== 'toplevel_page_agento-ai-connector-for-woocommerce') return;
        wp_enqueue_style('agento-wc-admin', AGENTO_WC_URL . 'assets/admin.css', [], AGENTO_WC_VERSION);
        if (is_rtl() && strpos(get_user_locale(), 'fa') === 0) {
            wp_enqueue_style('agento-wc-admin-persian', AGENTO_WC_URL . 'assets/admin-persian.css', ['agento-wc-admin'], AGENTO_WC_VERSION);
        }
        wp_enqueue_style('agento-wc-widget-settings', AGENTO_WC_URL . 'assets/widget-admin.css', ['agento-wc-admin'], AGENTO_WC_VERSION);
        wp_enqueue_script('agento-wc-admin', AGENTO_WC_URL . 'assets/admin.js', [], (string) filemtime(AGENTO_WC_DIR . 'assets/admin.js'), true);
        wp_localize_script('agento-wc-admin', 'AgentoWoo', [
            'ajaxUrl' => admin_url('admin-ajax.php'),
            'nonce' => wp_create_nonce('agento_oauth_result'),
            'connected' => $this->is_connected(),
            'syncNonce' => wp_create_nonce('agento_historical_sync_status'),
            'productSyncNonce' => wp_create_nonce('agento_product_sync_status'),
        ]);
    }

    public function render_admin_page(): void {
        if (!current_user_can('manage_woocommerce')) return;
        $tab = isset($_GET['tab']) ? sanitize_key(wp_unslash($_GET['tab'])) : 'overview';
        $allowed = ['overview', 'products', 'sales', 'notifications', 'settings'];
        if (!in_array($tab, $allowed, true)) $tab = 'overview';
        $settings = get_option(self::OPTION_KEY, []);
        $status = $this->api->request('api/v1/wordpress/plugin/status');
        $notice = isset($_GET['agento_notice']) ? sanitize_key(wp_unslash($_GET['agento_notice'])) : '';
        ?>
        <div class="wrap agento-wrap" dir="<?php echo is_rtl() ? 'rtl' : 'ltr'; ?>">
            <header class="agento-header">
                <div class="agento-brand"><img class="agento-brand-logo" src="<?php echo esc_url(AGENTO_WC_URL . 'assets/images/Logo.png'); ?>" alt="<?php esc_attr_e('Agento AI', 'agento-ai-connector-for-woocommerce'); ?>"><div><h1><?php esc_html_e('Agento AI Connector for WooCommerce', 'agento-ai-connector-for-woocommerce'); ?></h1><p><?php esc_html_e('Connect your store to your Agento AI assistant.', 'agento-ai-connector-for-woocommerce'); ?></p></div></div>
                <span class="agento-status <?php echo $this->is_connected() ? 'is-connected' : 'is-disconnected'; ?>"><i></i><?php echo $this->is_connected() ? esc_html__('Connected', 'agento-ai-connector-for-woocommerce') : esc_html__('Not connected', 'agento-ai-connector-for-woocommerce'); ?></span>
            </header>
            <?php if ($notice !== '') $this->render_notice_by_code($notice); ?>
            <nav class="agento-tabs">
                <?php foreach (['overview' => __('Overview', 'agento-ai-connector-for-woocommerce'), 'products' => __('Products', 'agento-ai-connector-for-woocommerce'), 'sales' => __('AI sales impact', 'agento-ai-connector-for-woocommerce'), 'notifications' => __('Notifications', 'agento-ai-connector-for-woocommerce'), 'settings' => __('Connection and settings', 'agento-ai-connector-for-woocommerce')] as $key => $label): ?>
                    <a class="<?php echo $tab === $key ? 'active' : ''; ?>" href="<?php echo esc_url(add_query_arg(['page' => 'agento-ai-connector-for-woocommerce', 'tab' => $key], admin_url('admin.php'))); ?>"><?php echo esc_html($label); ?></a>
                <?php endforeach; ?>
            </nav>
            <?php
            if ($tab === 'overview') $this->render_overview($status);
            elseif ($tab === 'products') $this->render_products($status);
            elseif ($tab === 'sales') $this->render_sales();
            elseif ($tab === 'notifications') $this->render_notifications();
            else $this->render_settings($settings);
            ?>
            <footer class="agento-footer"><?php
                /* translators: %s: Plugin version. */
                echo esc_html(sprintf(__('Connected to Agento AI · Version %s', 'agento-ai-connector-for-woocommerce'), AGENTO_WC_VERSION));
            ?></footer>
        </div>
        <?php
    }

    private function render_overview($status): void {
        $data = is_array($status) ? ($status['data'] ?? []) : [];
        $product_limit = isset($data['productKnowledgeBaseLimit']) ? (int) $data['productKnowledgeBaseLimit'] : 0;
        $product_used = isset($data['productKnowledgeBasesUsed']) ? (int) $data['productKnowledgeBasesUsed'] : 0;
        $summary = $this->api->request('api/v1/wordpress/plugin/reports/summary?period=month');
        $report = is_array($summary) ? ($summary['data'] ?? []) : [];
        ?>
        <section class="agento-welcome"><div><span class="eyebrow">داشبورد فروشگاه</span><h2>سلام، فروشگاهتان را با ایجنتو هوشمندتر کنید</h2><p>محصولات منتخب را همگام کنید، سفارش‌ها را برای سنجش اثر هوش مصنوعی بفرستید و کد رهگیری را در سفارش‌ها مدیریت کنید.</p></div><a class="agento-button" href="<?php echo esc_url(admin_url('admin.php?page=agento-ai-connector-for-woocommerce&tab=settings')); ?>">مدیریت اتصال</a></section>
        <?php if (is_wp_error($status)): ?><div class="agento-card agento-inline-message">برای نمایش اطلاعات و فعال‌کردن همگام‌سازی، ابتدا فروشگاه را از بخش اتصال به ایجنتو وصل کنید.</div><?php endif; ?>
        <?php if (!is_wp_error($status) && array_key_exists('orderTrackingEnabled', $data)): ?>
            <section class="agento-card"><h3>وضعیت پیگیری سفارش</h3><p class="muted">ایجنت متصل: <?php echo esc_html((string) ($data['agentName'] ?? '—')); ?> · ابزار ایجنت: <?php echo !empty($data['orderTrackingEnabled']) ? 'فعال' : 'غیرفعال'; ?> · پشتیبانی در پلن: <?php echo !empty($data['orderTrackingAvailableInPlan']) ? 'فعال' : 'غیرفعال'; ?></p></section>
        <?php endif; ?>
        <div class="agento-stats">
            <?php $this->stat_card('فروش منتسب به هوش مصنوعی', $this->money($report['aiInfluencedRevenue'] ?? 0), 'در بازهٔ ماه جاری', '↗'); ?>
            <?php $this->stat_card('سفارش‌های تحت‌تأثیر هوش مصنوعی', number_format_i18n((int) ($report['aiInfluencedOrders'] ?? 0)), 'بر اساس ثبت سفارش و گفت‌وگو', '✦'); ?>
            <?php $this->stat_card('محصول‌های همگام‌شده', number_format_i18n($product_used) . ($product_limit > 0 ? ' / ' . number_format_i18n($product_limit) : ''), 'سقف مطابق پلن فعال', '▦'); ?>
        </div>
        <section class="agento-card historical-sync"><div><h3>افزودن سابقهٔ خرید مشتریان</h3><p class="muted"><?php esc_html_e('Paid orders created in the last 90 days and currently processing or completed are synchronized in the background.', 'agento-ai-connector-for-woocommerce'); ?></p><div class="historical-progress" data-historical-progress hidden><div class="progress"><span data-progress-bar></span></div><p class="muted" data-progress-text aria-live="polite"></p><p class="historical-errors" data-progress-errors></p></div></div><form method="post" action="<?php echo esc_url(admin_url('admin-post.php')); ?>"><input type="hidden" name="action" value="agento_sync_existing_orders"><?php wp_nonce_field('agento_sync_existing_orders'); ?><button class="agento-button secondary" type="submit">همگام‌سازی سفارش‌های قبلی</button></form></section>
        <div class="agento-grid-two"><section class="agento-card"><div class="card-title"><h3>شروع سریع</h3><span class="soft-icon">✦</span></div><ol class="agento-steps"><li><b>اتصال حساب</b><span>از پنل مشتریان ایجنتو فروشگاه را به یک ایجنت وصل کنید.</span></li><li><b>انتخاب محصولات</b><span>محصولات قابل پیشنهاد را انتخاب و همگام‌سازی کنید.</span></li><li><b>ثبت سفارش‌ها</b><span>افزونه سفارش‌های ووکامرس را برای گزارش اثر هوش مصنوعی ارسال می‌کند.</span></li></ol><a class="agento-text-link" href="<?php echo esc_url(admin_url('admin.php?page=agento-ai-connector-for-woocommerce&tab=settings')); ?>">رفتن به تنظیمات ←</a></section>
        <section class="agento-card"><div class="card-title"><h3>وضعیت پلن</h3><span class="plan-pill"><?php echo esc_html((string) ($data['planName'] ?? '—')); ?></span></div><div class="limit-row"><span>پیام باقی‌مانده</span><b><?php echo isset($data['remainingMessages']) ? esc_html(number_format_i18n((int) $data['remainingMessages'])) : '—'; ?></b></div><div class="limit-row"><span>همگام‌سازی محصولات</span><b><?php echo esc_html(number_format_i18n($product_used) . ' از ' . ($product_limit > 0 ? number_format_i18n($product_limit) : '—')); ?></b></div><div class="progress"><span style="width:<?php echo esc_attr($product_limit > 0 ? (string) min(100, round(($product_used / $product_limit) * 100)) : '0'); ?>%"></span></div><p class="muted">اطلاعات پلن و سهمیه مستقیماً از سرویس حساب شما دریافت می‌شود.</p></section></div>
        <?php
    }

    private function render_products($status): void {
        $product_page = isset($_GET['product_page']) ? max(1, absint($_GET['product_page'])) : 1;
        $search = isset($_GET['search']) ? sanitize_text_field(wp_unslash($_GET['search'])) : '';
        $product_result = wc_get_products([
            'status' => ['publish'], 'limit' => self::BATCH_SIZE, 'page' => $product_page,
            'paginate' => true, 'orderby' => 'title', 'order' => 'ASC', 's' => $search,
        ]);
        $products = $product_result->products ?? [];
        $max_pages = max(1, (int) ($product_result->max_num_pages ?? 1));
        $data = is_array($status) ? ($status['data'] ?? []) : [];
        $limit = isset($data['productKnowledgeBaseLimit']) ? (int) $data['productKnowledgeBaseLimit'] : 0;
        $synced_ids = array_map('strval', is_array($data['syncedProductIds'] ?? null) ? $data['syncedProductIds'] : []);
        ?>
        <section class="agento-card"><div class="card-title"><div><h2>همگام‌سازی کاتالوگ محصولات</h2><p class="muted">محصولات منتخب، قیمت، توضیحات، ویژگی‌ها، موجودی، دسته‌بندی و نشانی صفحه برای پاسخ‌گویی ایجنت ارسال می‌شود.</p></div><span class="plan-pill">سقف پلن: <?php echo esc_html($limit > 0 ? number_format_i18n($limit) : 'پس از اتصال'); ?></span></div>
        <?php if (is_wp_error($status)): ?><div class="agento-inline-message">برای دریافت سهمیه و همگام‌سازی، اتصال ایجنتو را کامل کنید.</div><?php else: ?>
        <form method="get" class="product-search"><input type="hidden" name="page" value="agento-ai-connector-for-woocommerce"><input type="hidden" name="tab" value="products"><input type="search" name="search" value="<?php echo esc_attr($search); ?>" placeholder="جست‌وجوی محصول"><button type="submit" class="agento-button secondary">جست‌وجو</button></form>
        <form method="post" action="<?php echo esc_url(admin_url('admin-post.php')); ?>" data-product-sync-form><input type="hidden" name="action" value="agento_sync_products"><?php wp_nonce_field('agento_sync_products'); ?>
            <div class="product-toolbar"><span><?php echo esc_html(number_format_i18n((int) ($product_result->total ?? 0))); ?> محصول · صفحهٔ <?php echo esc_html(number_format_i18n($product_page)); ?> از <?php echo esc_html(number_format_i18n($max_pages)); ?></span><button type="submit" class="agento-button" <?php disabled($limit < 1 || count($products) < 1); ?>>همگام‌سازی محصولات انتخاب‌شده</button></div>
            <div class="product-table-wrap"><table class="widefat fixed striped agento-products"><thead><tr><th class="check-column"><input type="checkbox" data-select-all aria-label="انتخاب همه"></th><th>محصول</th><th>شناسه</th><th>قیمت</th><th>موجودی</th></tr></thead><tbody>
            <?php foreach ($products as $product): $stock_labels = wc_get_product_stock_status_options(); ?><tr><td><input type="checkbox" name="product_ids[]" value="<?php echo esc_attr((string) $product->get_id()); ?>" data-synced="<?php echo in_array((string) $product->get_id(), $synced_ids, true) ? '1' : '0'; ?>" aria-label="انتخاب محصول"></td><td><strong><?php echo esc_html($product->get_name()); ?></strong></td><td>#<?php echo esc_html((string) $product->get_id()); ?></td><td><?php echo wp_kses_post($product->get_price_html() ?: '—'); ?></td><td><?php echo esc_html($stock_labels[$product->get_stock_status()] ?? $product->get_stock_status()); ?></td></tr><?php endforeach; ?>
            <?php if (!$products): ?><tr><td colspan="5">محصول منتشرشده‌ای پیدا نشد.</td></tr><?php endif; ?></tbody></table></div>
            <?php if ($max_pages > 1): ?><div class="product-pagination"><?php if ($product_page > 1): ?><a href="<?php echo esc_url(add_query_arg(['page' => 'agento-ai-connector-for-woocommerce', 'tab' => 'products', 'product_page' => $product_page - 1, 'search' => $search], admin_url('admin.php'))); ?>">قبلی</a><?php endif; ?><span><?php echo esc_html(number_format_i18n($product_page) . ' / ' . number_format_i18n($max_pages)); ?></span><?php if ($product_page < $max_pages): ?><a href="<?php echo esc_url(add_query_arg(['page' => 'agento-ai-connector-for-woocommerce', 'tab' => 'products', 'product_page' => $product_page + 1, 'search' => $search], admin_url('admin.php'))); ?>">بعدی</a><?php endif; ?></div><?php endif; ?>
            <p class="muted">انتخاب‌ها هنگام جابه‌جایی صفحه‌ها در مرورگر نگه داشته می‌شوند.</p>
        </form><form method="post" action="<?php echo esc_url(admin_url('admin-post.php')); ?>"><input type="hidden" name="action" value="agento_sync_all_products"><?php wp_nonce_field('agento_sync_all_products'); ?><button type="submit" class="agento-button secondary">همگام‌سازی همهٔ محصولات</button> <button type="submit" name="in_stock_only" value="1" class="agento-button secondary"><?php esc_html_e('Sync all in-stock products', 'agento-ai-connector-for-woocommerce'); ?></button></form><?php $all_state = get_option('agento_wc_all_products_sync', []); ?><p class="muted" data-product-sync-progress><?php echo esc_html($all_state['message'] ?? ''); ?></p><?php endif; ?></section>
        <?php
    }

    private function render_sales(): void {
        $period = isset($_GET['period']) ? sanitize_key(wp_unslash($_GET['period'])) : 'month';
        if (!in_array($period, ['week', 'last30days', 'last90days'], true)) $period = 'week';
        $status = $this->api->request('api/v1/wordpress/plugin/status');
        $status_data = is_array($status) ? ($status['data'] ?? []) : [];
        $report_enabled = !is_wp_error($status) && !empty($status_data['hasAiSalesReport']);
        if ($report_enabled) {
            $result = $this->api->request('api/v1/wordpress/plugin/reports/summary?period=' . rawurlencode($period));
            $daily = $this->api->request('api/v1/wordpress/plugin/reports/daily?period=' . rawurlencode($period));
            $breakdown_result = $this->api->request('api/v1/wordpress/plugin/reports/influence-breakdown?period=' . rawurlencode($period));
            $recent_result = $this->api->request('api/v1/wordpress/plugin/reports/recent-orders?take=10');
            $archive_result = $this->api->request('api/v1/wordpress/plugin/reports/archives');
        } else {
            $result = $daily = $breakdown_result = $recent_result = null;
            $archive_result = null;
        }
        $summary = is_array($result) ? ($result['data'] ?? []) : [];
        $rows = is_array($daily) && is_array($daily['data'] ?? null) ? $daily['data'] : [];
        $chart_rows = $rows;
        $breakdown = is_array($breakdown_result) && is_array($breakdown_result['data'] ?? null) ? $breakdown_result['data'] : [];
        $recent_orders = is_array($recent_result) && is_array($recent_result['data'] ?? null) ? array_slice($recent_result['data'], 0, 10) : [];
        $archives = is_array($archive_result) && is_array($archive_result['data'] ?? null) ? array_slice($archive_result['data'], 0, 6) : [];
        ?>
        <section class="agento-card"><div class="card-title"><div><h2>تأثیر هوش مصنوعی بر فروش</h2><p class="muted">محاسبه از سفارش‌هایی که افزونه به حساب ایجنتو همگام کرده است.</p></div><form method="get"><input type="hidden" name="page" value="agento-ai-connector-for-woocommerce"><input type="hidden" name="tab" value="sales"><select name="period" onchange="this.form.submit()"><option value="week" <?php selected($period, 'week'); ?>>۷ روز گذشته</option><option value="last30days" <?php selected($period, 'last30days'); ?>>۳۰ روز گذشته</option><option value="last90days" <?php selected($period, 'last90days'); ?>>۹۰ روز گذشته</option></select></form></div>
        <?php if (!$report_enabled): ?>
            <div class="agento-inline-message"><?php if (is_wp_error($status)): ?>برای مشاهدهٔ گزارش ابتدا اتصال فروشگاه را کامل کنید.<?php else: ?>گزارش تأثیر فروش در پلن «<?php echo esc_html((string) ($status_data['planName'] ?? 'فعلی')); ?>» فعال نیست.<?php endif; ?></div>
        <?php elseif (is_wp_error($result)): ?>
            <div class="agento-inline-message">گزارش از سرویس دریافت نشد. اتصال را بررسی و صفحه را دوباره بارگذاری کنید.</div>
        <?php else: ?>
            <div class="agento-stats agento-stats-small">
                <?php $this->stat_card('سفارش‌های ثبت‌شده', number_format_i18n((int) ($summary['totalOrders'] ?? 0)), 'در بازهٔ انتخاب‌شده', '▤'); ?>
                <?php $this->stat_card('مجموع فروش', $this->money($summary['totalRevenue'] ?? 0), 'در سفارش‌های معتبر', '↗'); ?>
                <?php $this->stat_card('سفارش‌های منتسب به هوش مصنوعی', number_format_i18n((int) ($summary['aiInfluencedOrders'] ?? 0)), number_format_i18n((float) ($summary['aiInfluencePercentage'] ?? 0), 1) . '٪ از سفارش‌ها', '✦'); ?>
                <?php $this->stat_card('فروش منتسب به هوش مصنوعی', $this->money($summary['aiInfluencedRevenue'] ?? 0), number_format_i18n((float) ($summary['aiRevenuePercentage'] ?? 0), 1) . '٪ از درآمد', '◆'); ?>
            </div>
            <section class="chart-panel"><div class="chart-heading"><b>روند روزانهٔ فروش و تأثیر هوش مصنوعی</b><span><?php echo esc_html(count($chart_rows) ? 'کل بازهٔ انتخاب‌شده' : 'هنوز داده‌ای ثبت نشده است'); ?></span></div>
                <?php if ($chart_rows): $max = max(1.0, ...array_map(static fn($row) => (float) ($row['revenue'] ?? 0), $chart_rows)); ?>
                    <div class="chart-legend"><span><i class="legend-total"></i>فروش کل</span><span><i class="legend-ai"></i>فروش منتسب به هوش مصنوعی</span></div>
                    <div style="overflow-x:auto"><div class="bar-chart" style="min-width:<?php echo esc_attr((string) (count($chart_rows) * 38)); ?>px" role="img" aria-label="نمودار روزانه فروش کل و فروش منتسب به هوش مصنوعی">
                        <?php foreach ($chart_rows as $row): $total_height = max(2, (int) round(((float) ($row['revenue'] ?? 0) / $max) * 100)); $ai_height = max(0, (int) round(((float) ($row['aiRevenue'] ?? 0) / $max) * 100)); ?>
                            <div class="bar-col" tabindex="0"><div class="bar-area"><i class="bar-total" style="height:<?php echo esc_attr((string) $total_height); ?>%"></i><i class="bar-ai" style="height:<?php echo esc_attr((string) $ai_height); ?>%"></i><div class="chart-tooltip"><b><?php echo esc_html($this->persian_date((string) ($row['date'] ?? ''))); ?></b><span>فروش کل: <?php echo esc_html($this->money($row['revenue'] ?? 0)); ?></span><span>فروش منتسب: <?php echo esc_html($this->money($row['aiRevenue'] ?? 0)); ?></span><span>سفارش‌ها: <?php echo esc_html($this->persian_digits((string) ($row['orders'] ?? 0))); ?></span></div></div><span><?php echo esc_html($this->persian_digits((string) ($row['dateLabel'] ?? ''))); ?></span></div>
                        <?php endforeach; ?>
                    </div></div>
                <?php else: ?><div class="agento-empty compact">هنوز سفارشی در این بازه برای نمودار ثبت نشده است.</div><?php endif; ?>
            </section>
            <div class="agento-grid-two report-details">
                <section class="agento-card"><div class="card-title"><div><h3>نوع اثر هوش مصنوعی</h3><p class="muted">تفکیک سفارش‌های تحت‌تأثیر هوش مصنوعی</p></div></div>
                    <?php if ($breakdown): ?><div class="breakdown-list"><?php foreach ($breakdown as $item): $percentage = max(0, min(100, (float) ($item['percentage'] ?? 0))); ?><div class="breakdown-item"><div><b><?php echo esc_html((string) ($item['label'] ?? $item['type'] ?? 'نامشخص')); ?></b><span><?php echo esc_html(number_format_i18n((int) ($item['count'] ?? 0)) . ' سفارش · ' . number_format_i18n($percentage, 1) . '٪'); ?></span></div><div class="progress"><span style="width:<?php echo esc_attr((string) $percentage); ?>%"></span></div></div><?php endforeach; ?></div><?php else: ?><div class="agento-empty compact">هنوز سفارشی با اثر ثبت‌شدهٔ هوش مصنوعی وجود ندارد.</div><?php endif; ?>
                </section>
                <section class="agento-card"><div class="card-title"><div><h3>آخرین سفارش‌های منتسب به هوش مصنوعی</h3><p class="muted">فقط سفارش‌های معتبر همین اتصال فروشگاه</p></div></div>
                    <?php if ($recent_orders): ?><div class="recent-orders-wrap"><table class="widefat striped recent-orders"><thead><tr><th>سفارش</th><th>مشتری</th><th>مبلغ</th><th>نوع اثر</th></tr></thead><tbody><?php foreach ($recent_orders as $order): ?><tr><td><?php echo esc_html($this->persian_digits((string) ($order['externalOrderId'] ?? '—'))); ?><small><?php echo esc_html($this->persian_date((string) ($order['orderedAt'] ?? ''))); ?></small></td><td><?php echo esc_html((string) ($order['customerName'] ?? '—')); ?></td><td><?php echo esc_html($this->money($order['totalAmount'] ?? 0)); ?></td><td><?php echo esc_html((string) ($order['influenceType'] ?? '—')); ?></td></tr><?php endforeach; ?></tbody></table></div><?php else: ?><div class="agento-empty compact">هنوز سفارش منتسب به هوش مصنوعی ثبت نشده است.</div><?php endif; ?>
                </section>
            </div>
            <section class="agento-card archive-reports"><div class="card-title"><div><h3>گزارش‌های آرشیوشدهٔ حساب</h3><p class="muted">حداکثر ۶ گزارش اخیر حساب شما؛ گزارش‌های قدیمی ممکن است سفارش‌های چند فروشگاه همین حساب را در بر بگیرند. دریافت فایل پس از ورود به پنل انجام می‌شود.</p></div></div>
            <?php if (is_wp_error($archive_result)): ?><div class="agento-inline-message">دریافت فهرست گزارش‌ها انجام نشد.</div><?php elseif (!$archives): ?><div class="agento-empty compact">هنوز گزارشی برای آرشیو آماده نشده است.</div><?php else: ?><div class="archive-list"><?php foreach ($archives as $archive): $report_id = absint($archive['id'] ?? 0); ?><div class="archive-item"><div><b>گزارش شمارهٔ <?php echo esc_html($this->persian_digits((string) $report_id)); ?></b><small><?php echo esc_html($this->persian_date((string) ($archive['fromDate'] ?? '')) . ' تا ' . $this->persian_date((string) ($archive['toDate'] ?? ''))); ?></small></div><a class="agento-button secondary small" href="<?php echo esc_url('https://my.agentoai.app/downloads?report=' . $report_id); ?>" target="_blank" rel="noopener noreferrer">دریافت در پنل ↗</a></div><?php endforeach; ?></div><?php endif; ?></section>
        <?php endif; ?></section>
        <?php
    }

    private function render_notifications(): void {
        $result = $this->api->request('api/v1/wordpress/plugin/notifications');
        $items = array_slice(is_array($result) && is_array($result['data']['items'] ?? null) ? $result['data']['items'] : [], 0, 8);
        ?>
        <section class="agento-card"><div class="card-title"><div><h2>اعلان‌های ایجنتو</h2><p class="muted">۸ اعلان اخیر حساب ایجنتو برای مدیران فروشگاه.</p><a class="agento-button secondary" href="https://my.agentoai.app/notifications" target="_blank" rel="noopener noreferrer">مشاهدهٔ اطلاعیه‌ها در پنل ایجنتو ↗</a></div><span class="soft-icon">♧</span></div>
        <?php if (is_wp_error($result)): ?><div class="agento-inline-message">اتصال را کامل کنید تا اعلان‌های حساب نمایش داده شوند.</div><?php elseif (!$items): ?><div class="agento-empty"><span>✦</span><b>اعلان تازه‌ای ندارید</b><p>اعلان‌های حساب در همین صفحه نمایش داده می‌شوند.</p></div><?php else: ?><div class="notification-list"><?php foreach ($items as $item): $is_read = !empty($item['readAt']); ?><article class="notification-item <?php echo $is_read ? 'is-read' : 'is-unread'; ?>"><span class="notification-dot"></span><div class="notification-copy"><b><?php echo esc_html((string) ($item['title'] ?? 'اعلان ایجنتو')); ?></b><p><?php echo esc_html((string) ($item['body'] ?? $item['message'] ?? '')); ?></p><small><?php echo esc_html($this->persian_date((string) ($item['createdAt'] ?? ''))); ?></small></div><?php if (!$is_read && !empty($item['id'])): ?><form method="post" action="<?php echo esc_url(admin_url('admin-post.php')); ?>"><input type="hidden" name="action" value="agento_mark_notification_read"><input type="hidden" name="notification_id" value="<?php echo esc_attr((string) absint($item['id'])); ?>"><?php wp_nonce_field('agento_mark_notification_read'); ?><button class="agento-button secondary small" type="submit">خواندم</button></form><?php endif; ?></article><?php endforeach; ?></div><?php endif; ?></section>
        <?php
    }

    private function render_settings(array $settings): void {
        $oauth_url = wp_nonce_url(admin_url('admin-post.php?action=agento_begin_oauth'), 'agento_begin_oauth');
        ?>
        <div class="agento-grid-two"><section class="agento-card"><div class="card-title"><div><h2>اتصال امن به حساب ایجنتو</h2><p class="muted">برای ساخت اتصال باید مالک حساب در پنل مشتریان وارد شود.</p></div><span class="soft-icon">⌁</span></div>
            <div class="connect-callout"><b>۱. ورود از طریق پنل</b><p>با حساب ایجنتو وارد شوید، ایجنت فروشگاه را انتخاب کنید و اتصال را تأیید کنید. کلید اتصال فقط برای دامنهٔ همین سایت صادر می‌شود.</p><a class="agento-button" href="<?php echo esc_url($oauth_url); ?>">ورود و اتصال در my.agentoai.app ↗</a></div>
            <form method="post" action="<?php echo esc_url(admin_url('admin-post.php')); ?>" class="agento-form"><input type="hidden" name="action" value="agento_save_settings"><?php wp_nonce_field('agento_save_settings'); ?>
                <label for="agento_api_key">کلید اتصال فروشگاه</label><input id="agento_api_key" type="password" name="api_key" value="" autocomplete="new-password" placeholder="برای نگهداری کلید، از پنل اتصال آن را وارد کنید"><small>کلید در تنظیمات خصوصی وردپرس ذخیره می‌شود و در صفحه دوباره نمایش داده نمی‌شود.</small>
                <label class="check-line"><input type="checkbox" name="sync_customer_data" value="1" <?php checked(!empty($settings['sync_customer_data'])); ?>> ارسال اطلاعات تماس و نشانی سفارش برای نمایش پروفایل سفارش در ایجنتو (برای جست‌وجو با شماره تلفن یا ایمیل لازم است)</label>
                <p class="muted">برای نسبت‌دادن فروش به گفتگو، این گزینه باید فعال باشد و شماره یا ایمیل ثبت‌شده در گفتگو با سفارش مطابقت داشته باشد.</p>
                <label class="check-line"><input type="checkbox" name="sync_orders" value="1" <?php checked(!empty($settings['sync_orders'])); ?>> <?php esc_html_e('Synchronize paid orders in processing or completed status for sales reports and recommendations.', 'agento-ai-connector-for-woocommerce'); ?></label>
                <hr><h3>نمایش چت‌بات در فروشگاه</h3>
                <label class="check-line"><input type="checkbox" name="widget_enabled" value="1" <?php checked(!isset($settings['widget_enabled']) || !empty($settings['widget_enabled'])); ?>> نمایش خودکار چت‌بات در سایت</label>
                <label for="agento_widget_side">جایگاه چت‌بات</label><select id="agento_widget_side" name="widget_side"><option value="right" <?php selected(($settings['widget_side'] ?? 'right'), 'right'); ?>>پایین سمت راست</option><option value="left" <?php selected(($settings['widget_side'] ?? 'right'), 'left'); ?>>پایین سمت چپ</option></select>
                <div class="widget-position-fields"><label>فاصله افقی (px)<input type="number" name="widget_offset_x" min="0" max="500" value="<?php echo esc_attr((string) ($settings['widget_offset_x'] ?? 24)); ?>"></label><label>فاصله از پایین (px)<input type="number" name="widget_offset_y" min="0" max="500" value="<?php echo esc_attr((string) ($settings['widget_offset_y'] ?? 24)); ?>"></label></div>
                <label class="check-line"><input type="checkbox" name="widget_show_desktop" value="1" <?php checked(!isset($settings['widget_show_desktop']) || !empty($settings['widget_show_desktop'])); ?>> نمایش در دسکتاپ</label>
                <label class="check-line"><input type="checkbox" name="widget_show_mobile" value="1" <?php checked(!isset($settings['widget_show_mobile']) || !empty($settings['widget_show_mobile'])); ?>> نمایش در موبایل</label>
                <button class="agento-button" type="submit">ذخیره تنظیمات</button>
            </form>
            <form method="post" action="<?php echo esc_url(admin_url('admin-post.php')); ?>" class="test-connection-form"><input type="hidden" name="action" value="agento_test_connection"><?php wp_nonce_field('agento_test_connection'); ?><button class="agento-button secondary" type="submit">بررسی اتصال</button></form>
        </section><section class="agento-card"><div class="card-title"><h2>امنیت و دسترسی دامنه</h2><span class="plan-pill">HTTPS</span></div><ul class="security-list"><li>ارتباط افزونه با سرویس ایجنتو فقط از سمت سرور وردپرس انجام می‌شود.</li><li>درخواست‌ها با کلید اتصال اختصاصی و دامنهٔ ثبت‌شده بررسی می‌شوند.</li><li>سایت باید HTTPS عمومی داشته باشد؛ localhost و شبکه داخلی پذیرفته نمی‌شوند.</li><li>کلید اتصال و کلید کانال چت در مرورگر بازدیدکنندگان قرار نمی‌گیرند.</li></ul><div class="site-origin"><span>دامنه ثبت‌شده</span><code><?php echo esc_html($this->api->site_origin()); ?></code></div></section></div>
        <?php
    }

    private function stat_card(string $label, string $value, string $hint, string $icon = '•'): void { ?>
        <article class="agento-stat"><span class="stat-icon"><?php echo esc_html($icon); ?></span><div><span class="stat-label"><?php echo esc_html($label); ?></span><strong><?php echo esc_html($value); ?></strong><?php if ($hint !== ''): ?><small><?php echo esc_html($hint); ?></small><?php endif; ?></div></article>
    <?php }

    public function save_settings(): void {
        $this->authorize_admin('agento_save_settings');
        $current = get_option(self::OPTION_KEY, []);
        $key = isset($_POST['api_key']) ? sanitize_text_field(wp_unslash($_POST['api_key'])) : '';
        if ($key !== '' && !preg_match('/^agt_live_[A-Za-z0-9_-]{24,}$/', $key)) {
            $this->redirect('invalid_key');
        }
        $settings = [
            'api_key' => $key !== '' ? $key : (string) ($current['api_key'] ?? ''),
            'sync_customer_data' => isset($_POST['sync_customer_data']) ? 1 : 0,
            'sync_orders' => isset($_POST['sync_orders']) ? 1 : 0,
            'widget_enabled' => isset($_POST['widget_enabled']) ? 1 : 0,
            'widget_side' => isset($_POST['widget_side']) && sanitize_key(wp_unslash($_POST['widget_side'])) === 'left' ? 'left' : 'right',
            'widget_offset_x' => isset($_POST['widget_offset_x']) ? max(0, min(500, absint($_POST['widget_offset_x']))) : 24,
            'widget_offset_y' => isset($_POST['widget_offset_y']) ? max(0, min(500, absint($_POST['widget_offset_y']))) : 24,
            'widget_show_desktop' => isset($_POST['widget_show_desktop']) ? 1 : 0,
            'widget_show_mobile' => isset($_POST['widget_show_mobile']) ? 1 : 0,
        ];
        update_option(self::OPTION_KEY, $settings, false);
        $this->redirect('settings_saved');
    }

    public function test_connection(): void {
        $this->authorize_admin('agento_test_connection');
        $result = $this->api->request('api/v1/wordpress/plugin/status');
        $this->redirect(is_wp_error($result) ? 'connection_failed' : 'connection_ok');
    }

    public function begin_oauth(): void {
        if (!current_user_can('manage_woocommerce')) wp_die(esc_html__('اجازه دسترسی ندارید.', 'agento-ai-connector-for-woocommerce'), 403);
        check_admin_referer('agento_begin_oauth');
        $state = wp_generate_password(48, false, false);
        set_transient('agento_wc_oauth_state_' . get_current_user_id(), $state, 10 * MINUTE_IN_SECONDS);
        $portal_url = add_query_arg([
            'site_url' => home_url('/'),
            'redirect_uri' => admin_url('admin.php?page=agento-ai-connector-for-woocommerce&tab=settings'),
            'state' => $state,
        ], 'https://my.agentoai.app/integrations/wordpress');
        wp_safe_redirect(esc_url_raw($portal_url));
        exit;
    }

    public function allow_portal_redirect(array $hosts): array {
        $hosts[] = 'my.agentoai.app';
        return $hosts;
    }

    public function start_existing_order_sync(): void {
        $this->authorize_admin('agento_sync_existing_orders');
        if (!$this->is_connected()) $this->redirect('connection_failed', 'settings');
        $settings = get_option(self::OPTION_KEY, []);
        if (empty($settings['sync_orders'])) $this->redirect('orders_sync_disabled', 'settings');

        $lock = get_option('agento_wc_historical_order_sync', []);
        if (!empty($lock['running']) && isset($lock['total']) && (time() - (int) ($lock['started_at'] ?? 0)) < DAY_IN_SECONDS) {
            $this->redirect('historical_orders_running', 'overview');
        }
        $snapshot = time();
        $orders = wc_get_orders(['status' => ['processing', 'completed'], 'date_paid' => '>0', 'limit' => 1, 'paginate' => true, 'date_created' => ($snapshot - 90 * DAY_IN_SECONDS) . '...' . $snapshot, 'return' => 'ids']);
        update_option('agento_wc_historical_order_sync', ['running' => true, 'started_at' => $snapshot, 'page' => 1, 'total' => (int) $orders->total, 'processed' => 0, 'succeeded' => 0, 'failed' => 0, 'errors' => []], false);
        $this->schedule_historical_order_batch(1, 5);
        $this->redirect('historical_orders_queued', 'overview');
    }

    public function process_historical_order_batch(int $page): void {
        $state = get_option('agento_wc_historical_order_sync', []);
        $settings = get_option(self::OPTION_KEY, []);
        if (empty($state['running']) || $page !== (int) ($state['page'] ?? 0)) return;
        if (empty($settings['sync_orders']) || !$this->is_connected()) {
            $state['running'] = false;
            $state['errors'][] = 'اتصال فروشگاه یا تنظیم همگام‌سازی سفارش‌ها غیرفعال است.';
            update_option('agento_wc_historical_order_sync', $state, false);
            return;
        }

        $ids = wc_get_orders([
            'status' => ['processing', 'completed'],
            'date_paid' => '>0',
            'limit' => self::BATCH_SIZE,
            'offset' => (int) ($state['processed'] ?? 0),
            'orderby' => 'date',
            'order' => 'DESC',
            'date_created' => ((int) $state['started_at'] - 90 * DAY_IN_SECONDS) . '...' . (int) $state['started_at'],
            'return' => 'ids',
        ]);
        if ($ids) {
            $deadline = microtime(true) + 15;
            foreach ($ids as $order_id) {
                $order_id = (int) $order_id;
                $result = $this->send_order($order_id);
                $state['processed']++;
                if ($result === true) $state['succeeded']++;
                else {
                    $state['failed']++;
                    if (count($state['errors']) < 10) $state['errors'][] = 'سفارش #' . $order_id . ': ' . (is_wp_error($result) ? $result->get_error_message() : 'ارسال انجام نشد.');
                }
                if (microtime(true) >= $deadline) break;
            }
            $state['page'] = $page + 1;
            update_option('agento_wc_historical_order_sync', $state, false);
            $this->schedule_historical_order_batch($page + 1, 0);
            return;
        }

        $state['running'] = false;
        $state['completed_at'] = time();
        update_option('agento_wc_historical_order_sync', $state, false);
    }

    public function historical_sync_status(): void {
        if (!current_user_can('manage_woocommerce')) wp_send_json_error([], 403);
        check_ajax_referer('agento_historical_sync_status', 'nonce');
        wp_send_json_success(get_option('agento_wc_historical_order_sync', []));
    }

    private function schedule_historical_order_batch(int $page, int $delay): void {
        if ($delay === 0 && function_exists('as_enqueue_async_action')) {
            as_enqueue_async_action('agento_wc_historical_order_batch', [$page], 'agento-ai-connector-for-woocommerce');
        } elseif (function_exists('as_schedule_single_action')) {
            as_schedule_single_action(time() + $delay, 'agento_wc_historical_order_batch', [$page], 'agento-ai-connector-for-woocommerce');
        } else {
            wp_schedule_single_event(time() + $delay, 'agento_wc_historical_order_batch', [$page]);
        }
    }

    public function sync_products(): void {
        $this->authorize_admin('agento_sync_products');
        $ids = isset($_POST['product_ids']) && is_array($_POST['product_ids']) ? array_values(array_unique(array_filter(array_map('absint', wp_unslash($_POST['product_ids']))))) : [];
        if (count($ids) > self::BATCH_SIZE) $this->redirect('too_many_products', 'products');
        if (!$ids) $this->redirect('no_products_selected', 'products');
        $result = $this->send_product_batch($ids);
        if (is_wp_error($result)) {
            set_transient('agento_wc_product_error_' . get_current_user_id(), $result->get_error_message(), 5 * MINUTE_IN_SECONDS);
            $this->redirect('product_sync_failed', 'products');
        }
        $this->redirect('products_queued', 'products');
    }

    public function start_all_products_sync(): void {
        $this->authorize_admin('agento_sync_all_products');
        if (!$this->is_connected()) $this->redirect('connection_failed', 'settings');
        $state = get_option('agento_wc_all_products_sync', []);
        if (!empty($state['running'])) $this->redirect('products_all_running', 'products');
        $in_stock_only = isset($_POST['in_stock_only']) && wp_unslash($_POST['in_stock_only']) === '1';
        update_option('agento_wc_all_products_sync', ['running' => true, 'page' => 1, 'processed' => 0, 'waiting' => 0, 'in_stock_only' => $in_stock_only, 'message' => 'همگام‌سازی محصولات آغاز شد.'], false);
        wp_schedule_single_event(time() + 5, 'agento_wc_all_products_batch', [1]);
        $this->redirect('products_all_running', 'products');
    }

    public function product_sync_status(): void {
        if (!current_user_can('manage_woocommerce')) wp_send_json_error(null, 403);
        check_ajax_referer('agento_product_sync_status', 'nonce');
        $state = get_option('agento_wc_all_products_sync', []);
        if (!empty($state['running'])) spawn_cron();
        wp_send_json_success(['running' => !empty($state['running']), 'message' => (string) ($state['message'] ?? '')]);
    }

    public function process_weekly_products(): void {
        $state = get_option('agento_wc_weekly_products_state', []);
        $status = $this->api->request('api/v1/wordpress/plugin/status');
        $delay = DAY_IN_SECONDS;
        if (!is_wp_error($status) && !empty($status['data']['productAutoSyncEligible'])) {
            $processing = (string) ($status['data']['productSyncStatus'] ?? '');
            $bulk = get_option('agento_wc_all_products_sync', []);
            if (in_array($processing, ['Pending', 'Processing'], true) || !empty($bulk['running'])) {
                $delay = 60;
            } elseif ($processing === 'Failed') {
                $delay = HOUR_IN_SECONDS;
            } else {
                $ids = array_map('absint', is_array($status['data']['syncedProductIds'] ?? null) ? $status['data']['syncedProductIds'] : []);
                if (!isset($state['ids']) && time() >= (int) ($state['next'] ?? 0)) {
                    $state['ids'] = $ids;
                }
                if (isset($state['ids'])) {
                    $state['ids'] = array_values(array_intersect($state['ids'], $ids));
                    $batch = array_slice($state['ids'], 0, self::BATCH_SIZE);
                    if ($batch) {
                        $result = $this->send_product_batch($batch);
                        if (!is_wp_error($result)) $state['ids'] = array_slice($state['ids'], count($batch));
                        $delay = is_wp_error($result) ? HOUR_IN_SECONDS : 60;
                    } else {
                        unset($state['ids']);
                        $state['next'] = time() + WEEK_IN_SECONDS;
                    }
                }
            }
        } elseif (!is_wp_error($status)) {
            unset($state['ids']);
        }
        update_option('agento_wc_weekly_products_state', $state, false);
        wp_schedule_single_event(time() + $delay + wp_rand(0, 30), 'agento_wc_weekly_products');
    }

    public function process_all_products_batch(int $page): void {
        $state = get_option('agento_wc_all_products_sync', []);
        if (empty($state['running']) || $page !== (int) ($state['page'] ?? 0)) return;
        $status = $this->api->request('api/v1/wordpress/plugin/status');
        if (is_wp_error($status)) {
            if ($this->retry_product_batch($state, $page, $status)) return;
            $state['running'] = false;
            $state['message'] = 'دریافت وضعیت محصولات ناموفق بود: ' . $status->get_error_message();
        } else {
            $processing = (string) ($status['data']['productSyncStatus'] ?? '');
            if (in_array($processing, ['Pending', 'Processing'], true)) {
                $state['waiting'] = (int) ($state['waiting'] ?? 0) + 1;
                if ($state['waiting'] <= 120) {
                    $state['message'] = 'در انتظار تکمیل پردازش دستهٔ قبلی؛ ارسال‌شده: ' . number_format_i18n((int) $state['processed']);
                    update_option('agento_wc_all_products_sync', $state, false);
                    wp_schedule_single_event(time() + 30, 'agento_wc_all_products_batch', [$page]);
                    return;
                }
                $state['running'] = false;
                $state['message'] = 'پردازش دستهٔ قبلی تکمیل نشد؛ وضعیت پایگاه دانش را بررسی کنید.';
            } elseif ($processing === 'Failed') {
                $state['running'] = false;
                $state['message'] = 'پردازش کاتالوگ ناموفق بود: ' . (string) ($status['data']['productSyncError'] ?? 'خطای نامشخص');
            } elseif (!empty($state['in_stock_only']) && !is_array($status['data']['syncedProductIds'] ?? null)) {
                $state['running'] = false;
                $state['message'] = __('Could not retrieve the list of synchronized products. Please try again.', 'agento-ai-connector-for-woocommerce');
            } else {
                $query = ['status' => ['publish'], 'limit' => self::BATCH_SIZE, 'page' => $page, 'orderby' => 'ID', 'order' => 'ASC', 'return' => 'ids'];
                if (!empty($state['in_stock_only'])) $query['stock_status'] = 'instock';
                $ids = wc_get_products($query);
                if (!$ids) {
                    $state['running'] = false;
                    $state['message'] = 'همهٔ محصولات ارسال و پردازش شدند: ' . number_format_i18n((int) $state['processed']);
                } else {
                    $synced_ids = array_map('strval', is_array($status['data']['syncedProductIds'] ?? null) ? $status['data']['syncedProductIds'] : []);
                    $ids = array_values(array_filter($ids, static fn($id) => !in_array((string) $id, $synced_ids, true)));
                    if ($ids && isset($status['data']['productKnowledgeBaseLimit'], $status['data']['productKnowledgeBasesUsed'])) {
                        $remaining = max(0, (int) $status['data']['productKnowledgeBaseLimit'] - (int) $status['data']['productKnowledgeBasesUsed']);
                        if ($remaining === 0) {
                            $state['running'] = false;
                            $state['message'] = 'ظرفیت محصولات پلن تکمیل شد. محصولات ارسال‌شده: ' . number_format_i18n((int) $state['processed']);
                            update_option('agento_wc_all_products_sync', $state, false);
                            return;
                        }
                        $ids = array_slice($ids, 0, $remaining);
                    }
                    $result = $ids ? $this->send_product_batch($ids) : [];
                    if (is_wp_error($result)) {
                        if ($this->retry_product_batch($state, $page, $result)) return;
                        $state['running'] = false;
                        $state['message'] = 'ارسال محصولات ناموفق بود: ' . $result->get_error_message();
                    } else {
                        $state['processed'] = (int) $state['processed'] + count($ids);
                        $state['page'] = $page + 1;
                        $state['waiting'] = 0;
                        $state['retries'] = 0;
                        $state['message'] = 'محصولات ارسال‌شده: ' . number_format_i18n((int) $state['processed']) . '؛ در انتظار پردازش.';
                        update_option('agento_wc_all_products_sync', $state, false);
                        wp_schedule_single_event(time() + 30, 'agento_wc_all_products_batch', [$page + 1]);
                        return;
                    }
                }
            }
        }
        update_option('agento_wc_all_products_sync', $state, false);
    }

    private function retry_product_batch(array $state, int $page, \WP_Error $error): bool {
        $error_data = $error->get_error_data();
        $status = is_array($error_data) ? (int) ($error_data['status'] ?? 0) : 0;
        $retryable = $error->get_error_code() === 'agento_network_error' || $status === 429 || $status >= 500;
        $retries = (int) ($state['retries'] ?? 0);
        if (!$retryable || $retries >= 5) return false;

        $state['retries'] = $retries + 1;
        $state['message'] = 'ارتباط موقتاً برقرار نشد؛ تلاش مجدد برای همگام‌سازی انجام می‌شود.';
        update_option('agento_wc_all_products_sync', $state, false);
        wp_schedule_single_event(time() + min(900, 30 * (2 ** $retries)) + wp_rand(0, 30), 'agento_wc_all_products_batch', [$page]);
        return true;
    }

    private function send_product_batch(array $ids) {
        $products = [];
        foreach ($ids as $id) {
            $product = wc_get_product($id);
            if (!$product || $product->get_status() !== 'publish') continue;
            $terms = get_the_terms($id, 'product_cat');
            $categories = !is_wp_error($terms) && is_array($terms)
                ? array_slice(array_map(static fn($term) => wp_html_excerpt((string) $term->name, 120, ''), $terms), 0, 20)
                : [];
            $attributes = [];
            foreach (array_slice($product->get_attributes(), 0, 25) as $attribute) {
                if (!$attribute instanceof \WC_Product_Attribute) continue;
                $label = wp_html_excerpt((string) wc_attribute_label($attribute->get_name()), 128, '');
                $values = $attribute->is_taxonomy() ? wc_get_product_terms($id, $attribute->get_name(), ['fields' => 'names']) : $attribute->get_options();
                if (is_wp_error($values)) $values = [];
                $attributes[] = [
                    'name' => $label,
                    'values' => array_values(array_map(
                        static fn($value) => wp_html_excerpt(sanitize_text_field((string) $value), 200, ''),
                        array_slice((array) $values, 0, 20)
                    )),
                ];
            }
            $variants = [];
            if ($product->is_type(['variable', 'grouped'])) {
                foreach ($product->get_children() as $child_id) {
                    $child = wc_get_product($child_id);
                    if (!$child || $child->get_status() !== 'publish') continue;
                    $child_attributes = [];
                    foreach ($child->get_attributes() as $key => $value) {
                        if (!is_scalar($value)) continue;
                        $label = wc_attribute_label((string) $key, $product);
                        $term = taxonomy_exists((string) $key) ? get_term_by('slug', (string) $value, (string) $key) : false;
                        $child_attributes[] = ['name' => $label, 'values' => [$term && !is_wp_error($term) ? $term->name : (string) $value]];
                    }
                    $variants[] = [
                        'externalId' => (string) $child->get_id(), 'name' => $child->get_name(), 'sku' => $child->get_sku(),
                        'description' => wp_html_excerpt(wp_strip_all_tags($child->get_description()), 15000),
                        'shortDescription' => wp_html_excerpt(wp_strip_all_tags($child->get_short_description()), 4000),
                        'permalink' => get_permalink($child->get_id()),
                        'price' => (string) $child->get_price(), 'regularPrice' => (string) $child->get_regular_price(),
                        'salePrice' => (string) $child->get_sale_price(), 'stockStatus' => $child->get_stock_status(),
                        'attributes' => $child_attributes,
                    ];
                }
            }
            $products[] = [
                'externalId' => (string) $product->get_id(),
                'name' => wp_html_excerpt(wp_strip_all_tags($product->get_name()), 300, ''),
                'description' => wp_html_excerpt(wp_strip_all_tags($product->get_description()), 15000),
                'shortDescription' => wp_html_excerpt(wp_strip_all_tags($product->get_short_description()), 4000),
                'permalink' => get_permalink($product->get_id()),
                'sku' => $product->get_sku(),
                'price' => (string) $product->get_price(),
                'regularPrice' => (string) $product->get_regular_price(),
                'salePrice' => (string) $product->get_sale_price(),
                'stockStatus' => $product->get_stock_status(),
                'productType' => $product->get_type(),
                'variants' => $variants,
                'categories' => $categories,
                'attributes' => $attributes,
                'imageUrl' => wp_get_attachment_image_url($product->get_image_id(), 'full') ?: '',
                'rating' => (string) $product->get_average_rating(),
                'reviewCount' => (int) $product->get_review_count(),
            ];
        }
        $result = $this->api->request('api/v1/wordpress/plugin/products/sync', 'POST', ['products' => $products]);
        return $result;
    }

    public function queue_order_sync(int $order_id, $order = null): void {
        $settings = get_option(self::OPTION_KEY, []);
        if (empty($settings['sync_orders']) || !$this->is_connected()) return;
        if (function_exists('as_enqueue_async_action')) {
            as_enqueue_async_action('agento_wc_send_order', [$order_id], 'agento-ai-connector-for-woocommerce');
        } else {
            if (!wp_next_scheduled('agento_wc_send_order', [$order_id])) {
                wp_schedule_single_event(time() + 5, 'agento_wc_send_order', [$order_id]);
            }
        }
    }

    public function capture_order_attribution($order): void {
        if (!$order instanceof \WC_Order || empty($_COOKIE['agento_attribution'])) return;
        $raw = wp_unslash($_COOKIE['agento_attribution']);
        if (!is_string($raw) || strlen($raw) > 4096) return;
        $data = json_decode($raw, true);
        if (!is_array($data) || empty($data['id']) || empty($data['token']) || !is_string($data['token']) || strlen($data['token']) > 2048) return;
        $order->update_meta_data('_agento_conversation_id', absint($data['id']));
        $order->update_meta_data('_agento_conversation_token', sanitize_text_field($data['token']));
    }

    public function send_order(int $order_id) {
        $order = wc_get_order($order_id);
        if (!$order || !$this->is_connected()) return false;
        $settings = get_option(self::OPTION_KEY, []);
        if (empty($settings['sync_orders']) || !in_array($order->get_status(), ['processing', 'completed'], true) || !$order->get_date_paid()) return false;
        $items = [];
        foreach ($order->get_items('line_item') as $item) {
            $product = $item->get_product();
            $items[] = [
                'productId' => (string) ($product ? $product->get_id() : $item->get_product_id()),
                'productName' => $item->get_name(),
                'quantity' => (int) $item->get_quantity(),
                'unitPrice' => (float) $order->get_item_total($item, false, true),
                'totalPrice' => (float) $item->get_total(),
            ];
        }
        $payload = [
            'orderId' => (string) $order->get_id(),
            'orderNumber' => (string) $order->get_order_number(),
            'totalAmount' => (float) $order->get_total(),
            'currency' => $order->get_currency(),
            'status' => $order->get_status(),
            'trackingCode' => (string) $order->get_meta(self::ORDER_TRACKING_META),
            'orderedAt' => $order->get_date_created() ? $order->get_date_created()->date(DATE_ATOM) : gmdate(DATE_ATOM),
            'paymentMethod' => $order->get_payment_method_title(),
            'items' => $items,
            'conversationId' => (int) $order->get_meta('_agento_conversation_id'),
            'conversationToken' => (string) $order->get_meta('_agento_conversation_token'),
        ];
        if (!empty($settings['sync_customer_data'])) {
            $payload += [
                'customerName' => trim($order->get_formatted_billing_full_name()),
                'customerPhone' => $order->get_billing_phone(),
                'customerEmail' => $order->get_billing_email(),
                'customerAddress' => trim($order->get_billing_address_1() . ' ' . $order->get_billing_address_2()),
                'customerCity' => $order->get_billing_city(),
                'customerCountry' => $order->get_billing_country(),
            ];
        }
        $response = $this->api->request('api/v1/order/webhook', 'POST', $payload);
        if (is_wp_error($response)) {
            $attempts = (int) $order->get_meta('_agento_sync_attempts', true) + 1;
            $order->update_meta_data('_agento_sync_attempts', $attempts);
            $order->save_meta_data();
            if ($attempts < 5) {
                $retry_at = time() + min(3600, 60 * (2 ** $attempts));
                if (function_exists('as_schedule_single_action')) {
                    as_schedule_single_action($retry_at, 'agento_wc_send_order', [$order_id], 'agento-ai-connector-for-woocommerce');
                } elseif (!wp_next_scheduled('agento_wc_send_order', [$order_id])) {
                    wp_schedule_single_event($retry_at, 'agento_wc_send_order', [$order_id]);
                }
            }
            return $response;
        }
        $order->delete_meta_data('_agento_sync_attempts');
        $order->update_meta_data('_agento_synced_at', gmdate('c'));
        $order->save_meta_data();
        return true;
    }

    public function render_tracking_field($order): void {
        if (!$order instanceof \WC_Order || !current_user_can('edit_shop_order', $order->get_id())) return;
        woocommerce_wp_text_input([
            'id' => self::ORDER_TRACKING_META,
            'label' => __('کد رهگیری پستی', 'agento-ai-connector-for-woocommerce'),
            'value' => $order->get_meta(self::ORDER_TRACKING_META),
            'desc_tip' => true,
            'description' => __('با ذخیره سفارش، کد رهگیری برای ایجنتو هم ارسال می‌شود.', 'agento-ai-connector-for-woocommerce'),
        ]);
    }

    public function save_tracking_field(int $order_id, $post = null): void {
        if (!current_user_can('edit_shop_order', $order_id) || !isset($_POST[self::ORDER_TRACKING_META])) return;
        if (!isset($_POST['woocommerce_meta_nonce']) || !wp_verify_nonce(sanitize_text_field(wp_unslash($_POST['woocommerce_meta_nonce'])), 'woocommerce_save_data')) return;
        $order = wc_get_order($order_id);
        if (!$order) return;
        $order->update_meta_data(self::ORDER_TRACKING_META, sanitize_text_field(wp_unslash($_POST[self::ORDER_TRACKING_META])));
        $order->save();
        if (in_array($order->get_status(), ['processing', 'completed'], true)) $this->queue_order_sync($order_id, $order);
    }

    public function save_tracking_object($order): void {
        if (!$order instanceof \WC_Order || !current_user_can('edit_shop_order', $order->get_id()) || !isset($_POST[self::ORDER_TRACKING_META])) return;
        $order->update_meta_data(self::ORDER_TRACKING_META, sanitize_text_field(wp_unslash($_POST[self::ORDER_TRACKING_META])));
    }

    public function save_oauth_result(): void {
        if (!current_user_can('manage_woocommerce') || !check_ajax_referer('agento_oauth_result', 'nonce', false)) {
            wp_send_json_error(['message' => __('درخواست معتبر نیست.', 'agento-ai-connector-for-woocommerce')], 403);
        }
        $state = isset($_POST['state']) ? sanitize_text_field(wp_unslash($_POST['state'])) : '';
        $expected = get_transient('agento_wc_oauth_state_' . get_current_user_id());
        if (!$expected || !hash_equals((string) $expected, $state)) {
            wp_send_json_error(['message' => __('درخواست اتصال منقضی یا نامعتبر است.', 'agento-ai-connector-for-woocommerce')], 400);
        }
        $key = isset($_POST['api_key']) ? sanitize_text_field(wp_unslash($_POST['api_key'])) : '';
        if (!preg_match('/^agt_live_[A-Za-z0-9_-]{24,}$/', $key)) {
            wp_send_json_error(['message' => __('کلید اتصال معتبر نیست.', 'agento-ai-connector-for-woocommerce')], 400);
        }
        $settings = get_option(self::OPTION_KEY, []);
        $settings['api_key'] = $key;
        update_option(self::OPTION_KEY, $settings, false);
        delete_transient('agento_wc_oauth_state_' . get_current_user_id());
        wp_send_json_success(['message' => __('اتصال با موفقیت ذخیره شد.', 'agento-ai-connector-for-woocommerce')]);
    }

    public function mark_notification_read(): void {
        $this->authorize_admin('agento_mark_notification_read');
        $notification_id = isset($_POST['notification_id']) ? absint(wp_unslash($_POST['notification_id'])) : 0;
        if ($notification_id < 1) $this->redirect('notification_update_failed', 'notifications');

        $result = $this->api->request(
            'api/v1/wordpress/plugin/notifications/' . $notification_id . '/read',
            'PATCH',
            []
        );
        $this->redirect(is_wp_error($result) ? 'notification_update_failed' : 'notification_read', 'notifications');
    }

    public function render_admin_notice(): void {
        if (!isset($_GET['page']) || sanitize_key(wp_unslash($_GET['page'])) !== 'agento-ai-connector-for-woocommerce' || !$this->is_connected()) return;
        if (!function_exists('wc_get_orders')) return;
        $count = wc_get_orders(['status' => ['processing', 'completed'], 'limit' => 1, 'return' => 'ids']);
        if (!$count && current_user_can('manage_woocommerce')) {
            echo '<div class="notice notice-info"><p>' . esc_html__('افزونه نصب و اتصال شده است؛ با ثبت اولین سفارش پرداخت‌شده، دادهٔ سفارش برای گزارش ایجنتو ارسال می‌شود.', 'agento-ai-connector-for-woocommerce') . '</p></div>';
        }
    }

    private function authorize_admin(string $nonce_action): void {
        if (!current_user_can('manage_woocommerce')) wp_die(esc_html__('اجازه دسترسی ندارید.', 'agento-ai-connector-for-woocommerce'), 403);
        check_admin_referer($nonce_action);
    }

    private function is_connected(): bool {
        $settings = get_option(self::OPTION_KEY, []);
        return !empty($settings['api_key']);
    }

    private function persian_digits(string $value): string {
        return strtr($value, ['0' => '۰', '1' => '۱', '2' => '۲', '3' => '۳', '4' => '۴', '5' => '۵', '6' => '۶', '7' => '۷', '8' => '۸', '9' => '۹']);
    }

    private function persian_date(string $value): string {
        if ($value === '') return '—';
        try {
            $date = (new \DateTimeImmutable($value))->setTimezone(wp_timezone());
            if (!is_rtl() || strpos(get_user_locale(), 'fa') !== 0) return wp_date(get_option('date_format'), $date->getTimestamp());
            $year = (int) $date->format('Y');
            $month = (int) $date->format('n');
            $day = (int) $date->format('j');
            $offsets = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
            $leap_year = $month > 2 ? $year + 1 : $year;
            $days = 355666 + 365 * $year + intdiv($leap_year + 3, 4) - intdiv($leap_year + 99, 100) + intdiv($leap_year + 399, 400) + $day + $offsets[$month - 1];
            $jalali_year = -1595 + 33 * intdiv($days, 12053);
            $days %= 12053;
            $jalali_year += 4 * intdiv($days, 1461);
            $days %= 1461;
            if ($days > 365) { $jalali_year += intdiv($days - 1, 365); $days = ($days - 1) % 365; }
            $jalali_month = $days < 186 ? 1 + intdiv($days, 31) : 7 + intdiv($days - 186, 30);
            $jalali_day = 1 + ($days < 186 ? $days % 31 : ($days - 186) % 30);
            return $this->persian_digits(sprintf('%04d/%02d/%02d', $jalali_year, $jalali_month, $jalali_day));
        } catch (\Exception $exception) { return '—'; }
    }

    private function money($value): string {
        return function_exists('wc_price') ? wp_strip_all_tags(wc_price((float) $value)) : number_format_i18n((float) $value);
    }

    private function redirect(string $notice, string $tab = 'settings'): void {
        wp_safe_redirect(add_query_arg(['page' => 'agento-ai-connector-for-woocommerce', 'tab' => $tab, 'agento_notice' => $notice], admin_url('admin.php')));
        exit;
    }

    private function render_notice_by_code(string $code): void {
        $messages = [
            'invalid_key' => ['error', 'قالب کلید اتصال معتبر نیست.'],
            'settings_saved' => ['success', 'تنظیمات ذخیره شد.'],
            'connection_failed' => ['error', 'اتصال تأیید نشد؛ کلید و دسترسی سرویس را بررسی کنید.'],
            'connection_ok' => ['success', 'اتصال ایجنتو فعال است.'],
            'no_products_selected' => ['warning', 'برای همگام‌سازی حداقل یک محصول انتخاب کنید.'],
            'too_many_products' => ['warning', 'در هر بار همگام‌سازی حداکثر ۲۰ محصول انتخاب کنید.'],
            'products_queued' => ['success', 'درخواست همگام‌سازی محصولات به ایجنتو ارسال شد.'],
            'products_all_running' => ['success', 'همگام‌سازی محصولات در پس‌زمینه اجرا می‌شود؛ وضعیت در همین صفحه نمایش داده می‌شود.'],
            'product_sync_failed' => ['error', 'همگام‌سازی انجام نشد؛ اتصال یا سهمیهٔ پلن را بررسی کنید.'],
            'historical_orders_queued' => ['success', 'همگام‌سازی سفارش‌های قبلی در پس‌زمینه آغاز شد.'],
            'historical_orders_running' => ['warning', 'همگام‌سازی سفارش‌های قبلی از قبل در حال اجراست.'],
            'orders_sync_disabled' => ['warning', 'ابتدا گزینهٔ همگام‌سازی سفارش‌ها را در تنظیمات فعال کنید.'],
            'notification_read' => ['success', 'اعلان به‌عنوان خوانده‌شده ثبت شد.'],
            'notification_update_failed' => ['error', 'وضعیت اعلان به‌روزرسانی نشد. اتصال سرویس را بررسی کنید.'],
        ];
        if (!isset($messages[$code])) return;
        [$type, $message] = $messages[$code];
        if ($code === 'product_sync_failed') {
            $detail = get_transient('agento_wc_product_error_' . get_current_user_id());
            if (is_string($detail) && $detail !== '') $message .= ' ' . $detail;
            delete_transient('agento_wc_product_error_' . get_current_user_id());
        }
        echo '<div class="notice notice-' . esc_attr($type) . ' is-dismissible"><p>' . esc_html($message) . '</p></div>';
    }
}
