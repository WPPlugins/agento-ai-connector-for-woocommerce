<?php
/**
 * Plugin Name: Agento AI Connector for WooCommerce
 * Description: Connect WooCommerce to Agento AI to synchronize products and orders, manage shipment tracking, and view sales reports.
 * Version: 1.0.0
 * Plugin URI: https://fa.wordpress.org/plugins/agento-ai-connector-for-woocommerce
 * Requires at least: 6.5
 * Requires PHP: 7.4
 * Requires Plugins: woocommerce
 * Author: Agento AI
 * Author URI: https://www.agentoai.app/
 * Text Domain: agento-ai-connector-for-woocommerce
 * License: GPL-2.0-or-later
 * License URI: https://www.gnu.org/licenses/gpl-2.0.html
 */

defined('ABSPATH') || exit;

define('AGENTO_WC_VERSION', '1.0.0');
define('AGENTO_WC_FILE', __FILE__);
define('AGENTO_WC_DIR', plugin_dir_path(__FILE__));
define('AGENTO_WC_URL', plugin_dir_url(__FILE__));

require_once AGENTO_WC_DIR . 'includes/class-agento-ai-connector-for-woocommerce-api-client.php';
require_once AGENTO_WC_DIR . 'includes/class-agento-ai-connector-for-woocommerce-widget-controller.php';
require_once AGENTO_WC_DIR . 'includes/class-agento-ai-connector-for-woocommerce-plugin.php';

add_action('before_woocommerce_init', static function (): void {
    if (class_exists(\Automattic\WooCommerce\Utilities\FeaturesUtil::class)) {
        \Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility(
            'custom_order_tables',
            AGENTO_WC_FILE,
            true
        );
    }
});

add_action('plugins_loaded', static function (): void {
    if (!class_exists('WooCommerce')) {
        add_action('admin_notices', static function (): void {
            if (current_user_can('activate_plugins')) {
                echo '<div class="notice notice-warning"><p>' . esc_html__('Agento AI Connector for WooCommerce requires WooCommerce to be installed and active.', 'agento-ai-connector-for-woocommerce') . '</p></div>';
            }
        });
        return;
    }

    \Agento\WooCommerce\Plugin::instance();
});
