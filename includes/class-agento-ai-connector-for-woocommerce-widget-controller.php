<?php
namespace Agento\WooCommerce;

defined('ABSPATH') || exit;

/** Frontend widget bridge. The connection secret stays on the WordPress server. */
final class Widget_Controller {
    private Api_Client $api;

    public function __construct(Api_Client $api) {
        $this->api = $api;
        add_action('rest_api_init', [$this, 'register_routes']);
        add_action('wp_enqueue_scripts', [$this, 'enqueue_widget']);
    }

    public function register_routes(): void {
        $permission = [$this, 'allow_widget_request'];
        $base = '/widget';

        register_rest_route('agento/v1', $base . '/config', [
            'methods' => 'GET', 'callback' => fn(\WP_REST_Request $request) => $this->proxy('api/v1/wordpress/plugin/chat/public-chat/config', 'GET', $request), 'permission_callback' => $permission,
        ]);
        register_rest_route('agento/v1', $base . '/start', [
            'methods' => 'POST', 'callback' => fn(\WP_REST_Request $request) => $this->proxy('api/v1/wordpress/plugin/chat/public-chat/start', 'POST', $request), 'permission_callback' => $permission,
        ]);
        register_rest_route('agento/v1', $base . '/message', [
            'methods' => 'POST', 'callback' => fn(\WP_REST_Request $request) => $this->proxy('api/v1/wordpress/plugin/chat/public-chat/message', 'POST', $request), 'permission_callback' => $permission,
        ]);
        register_rest_route('agento/v1', $base . '/updates', [
            'methods' => 'POST', 'callback' => fn(\WP_REST_Request $request) => $this->proxy('api/v1/wordpress/plugin/chat/public-chat/updates', 'POST', $request), 'permission_callback' => $permission,
        ]);
        register_rest_route('agento/v1', $base . '/message/(?P<messageId>[0-9]+)/approve', [
            'methods' => 'POST', 'callback' => fn(\WP_REST_Request $request) => $this->proxy('api/v1/wordpress/plugin/chat/public-chat/message/' . absint($request['messageId']) . '/approve', 'POST', $request), 'permission_callback' => $permission,
        ]);
        register_rest_route('agento/v1', $base . '/message/(?P<messageId>[0-9]+)/reject', [
            'methods' => 'POST', 'callback' => fn(\WP_REST_Request $request) => $this->proxy('api/v1/wordpress/plugin/chat/public-chat/message/' . absint($request['messageId']) . '/reject', 'POST', $request), 'permission_callback' => $permission,
        ]);
        register_rest_route('agento/v1', $base . '/end', [
            'methods' => 'POST', 'callback' => fn(\WP_REST_Request $request) => $this->proxy('api/v1/wordpress/plugin/chat/public-chat/end', 'POST', $request), 'permission_callback' => $permission,
        ]);
        register_rest_route('agento/v1', $base . '/handoff', [
            'methods' => 'POST', 'callback' => fn(\WP_REST_Request $request) => $this->proxy('api/v1/wordpress/plugin/chat/public-chat/handoff', 'POST', $request), 'permission_callback' => $permission,
        ]);
        register_rest_route('agento/v1', $base . '/forms/submit', [
            'methods' => 'POST', 'callback' => fn(\WP_REST_Request $request) => $this->proxy('api/v1/wordpress/plugin/chat/forms/submit', 'POST', $request), 'permission_callback' => $permission,
        ]);
    }

    public function allow_widget_request(\WP_REST_Request $request) {
        $origin = trim((string) $request->get_header('origin'));
        $referer = trim((string) $request->get_header('referer'));
        $candidate = $origin !== '' ? $origin : $referer;

        // Same-origin POSTs carry Origin. A GET config contains public display data only.
        if ($candidate === '' && $request->get_method() === 'GET') return true;
        if ($candidate === '' || !$this->same_origin($candidate)) {
            return new \WP_Error('agento_widget_origin_denied', __('The chatbot request did not originate from an allowed domain.', 'agento-ai-connector-for-woocommerce'), ['status' => 403]);
        }

        return true;
    }

    public function enqueue_widget(): void {
        $settings = get_option(Plugin::OPTION_KEY, []);
        if (empty($settings['api_key']) || (isset($settings['widget_enabled']) && empty($settings['widget_enabled']))) return;

        wp_enqueue_style('agento-wc-widget-font', AGENTO_WC_URL . 'assets/widget-font.css', [], (string) filemtime(AGENTO_WC_DIR . 'assets/widget-font.css'));
        wp_enqueue_script('agento-wc-widget', AGENTO_WC_URL . 'assets/widget.js', [], (string) filemtime(AGENTO_WC_DIR . 'assets/widget.js'), true);
        wp_localize_script('agento-wc-widget', 'AgentoConfig', [
            'apiUrl' => untrailingslashit(rest_url('agento/v1/widget')),
            'position' => ($settings['widget_side'] ?? 'right') === 'left' ? 'bottom-left' : 'bottom-right',
            'offsetX' => max(0, min(500, (int) ($settings['widget_offset_x'] ?? 24))),
            'offsetY' => max(0, min(500, (int) ($settings['widget_offset_y'] ?? 24))),
            'showDesktop' => !isset($settings['widget_show_desktop']) || !empty($settings['widget_show_desktop']),
            'showMobile' => !isset($settings['widget_show_mobile']) || !empty($settings['widget_show_mobile']),
            'fontUrl' => AGENTO_WC_URL . 'assets/fonts/Sahel.woff2',
        ]);
    }

    private function proxy(string $path, string $method, \WP_REST_Request $request) {
        $raw = (string) $request->get_body();
        if (strlen($raw) > 32768) {
            return new \WP_Error('agento_widget_payload_too_large', __('The chatbot request is too large.', 'agento-ai-connector-for-woocommerce'), ['status' => 413]);
        }

        $clientIp = isset($_SERVER['REMOTE_ADDR']) ? trim((string) $_SERVER['REMOTE_ADDR']) : '';
        $headers = [];
        if ($clientIp !== '' && filter_var($clientIp, FILTER_VALIDATE_IP)) {
            $headers['X-Agento-Visitor-IP'] = $clientIp;
        }
        $userAgent = sanitize_text_field((string) $request->get_header('user-agent'));
        if ($userAgent !== '') $headers['X-Agento-Widget-User-Agent'] = substr($userAgent, 0, 512);

        $response = $this->api->request($path, $method, $method === 'GET' ? null : ($request->get_json_params() ?: []), $headers);
        if (is_wp_error($response)) {
            $status = (int) ($response->get_error_data()['status'] ?? 502);
            return new \WP_Error('agento_widget_upstream_error', $response->get_error_message(), ['status' => $status >= 400 && $status <= 599 ? $status : 502]);
        }

        return $response;
    }

    private function same_origin(string $candidate): bool {
        $expected = wp_parse_url($this->api->site_origin());
        $actual = wp_parse_url($candidate);
        if (!is_array($expected) || !is_array($actual)) return false;

        $expectedScheme = strtolower((string) ($expected['scheme'] ?? ''));
        $actualScheme = strtolower((string) ($actual['scheme'] ?? ''));
        $expectedHost = strtolower((string) ($expected['host'] ?? ''));
        $actualHost = strtolower((string) ($actual['host'] ?? ''));
        $expectedPort = (int) ($expected['port'] ?? ($expectedScheme === 'https' ? 443 : 80));
        $actualPort = (int) ($actual['port'] ?? ($actualScheme === 'https' ? 443 : 80));

        return $expectedScheme !== '' && $actualScheme === $expectedScheme
            && $expectedHost !== '' && hash_equals($expectedHost, $actualHost)
            && $expectedPort === $actualPort;
    }
}
