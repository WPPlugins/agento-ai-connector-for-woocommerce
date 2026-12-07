<?php
namespace Agento\WooCommerce;

defined('ABSPATH') || exit;

final class Api_Client {
    private const DEFAULT_API_BASE = 'https://api.agentoai.app';

    public function request(string $path, string $method = 'GET', ?array $body = null, array $extra_headers = []) {
        $settings = get_option(Plugin::OPTION_KEY, []);
        $secret = isset($settings['api_key']) ? trim((string) $settings['api_key']) : '';
        if ($secret === '') {
            return new \WP_Error('agento_not_connected', __('Connect your store to Agento first.', 'agento-ai-connector-for-woocommerce'));
        }

        $base = $this->api_base();
        $url = $base . '/' . ltrim($path, '/');
        $headers = array_merge([
            'Accept' => 'application/json',
            'Content-Type' => 'application/json; charset=utf-8',
            'X-Agento-Secret' => $secret,
            'X-Agento-Site' => $this->site_origin(),
            'User-Agent' => 'agento-ai-connector-for-woocommerce/' . AGENTO_WC_VERSION . '; ' . home_url('/'),
        ], $extra_headers);

        $args = [
            'method' => strtoupper($method),
            'timeout' => 20,
            'redirection' => 0,
            'headers' => $headers,
            'data_format' => 'body',
            'body' => $body === null ? null : wp_json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
            'limit_response_size' => 1048576,
        ];
        $response = wp_remote_request($url, $args);
        if (is_wp_error($response)) {
            return new \WP_Error('agento_network_error', __('Could not connect to Agento. Check your server network and TLS settings.', 'agento-ai-connector-for-woocommerce'));
        }

        $status = (int) wp_remote_retrieve_response_code($response);
        $raw = (string) wp_remote_retrieve_body($response);
        $decoded = json_decode($raw, true);
        if ($status < 200 || $status >= 300) {
            $message = is_array($decoded) && isset($decoded['message'])
                ? sanitize_text_field((string) $decoded['message'])
                : __('The Agento API request failed.', 'agento-ai-connector-for-woocommerce');
            return new \WP_Error('agento_api_error', $message . ' (HTTP ' . $status . ')', ['status' => $status]);
        }

        if (is_array($decoded) && array_key_exists('success', $decoded) && $decoded['success'] === false) {
            return new \WP_Error('agento_api_error', sanitize_text_field((string) ($decoded['message'] ?? __('The request failed.', 'agento-ai-connector-for-woocommerce'))));
        }
        return is_array($decoded) ? $decoded : [];
    }

    public function api_base(): string {
        if (defined('AGENTO_WC_API_BASE_URL')) {
            $candidate = (string) AGENTO_WC_API_BASE_URL;
        } else {
            $candidate = self::DEFAULT_API_BASE;
        }

        $parts = wp_parse_url($candidate);
        if (!is_array($parts) ||
            strtolower((string) ($parts['scheme'] ?? '')) !== 'https' ||
            strtolower((string) ($parts['host'] ?? '')) !== 'api.agentoai.app' ||
            isset($parts['user']) || isset($parts['pass']) || isset($parts['query']) || isset($parts['fragment'])) {
            return self::DEFAULT_API_BASE;
        }

        return untrailingslashit(esc_url_raw($candidate));
    }

    public function site_origin(): string {
        $parts = wp_parse_url(home_url('/'));
        $scheme = isset($parts['scheme']) ? strtolower((string) $parts['scheme']) : 'https';
        $host = isset($parts['host']) ? strtolower((string) $parts['host']) : '';
        $port = isset($parts['port']) && !in_array((int) $parts['port'], [80, 443], true) ? ':' . (int) $parts['port'] : '';
        return $host === '' ? '' : $scheme . '://' . $host . $port;
    }
}
