<?php
defined('WP_UNINSTALL_PLUGIN') || exit;

// Keep the connection and order data by default. A site owner may explicitly
// opt in to deleting plugin settings before uninstalling.
if (defined('AGENTO_WC_DELETE_SETTINGS_ON_UNINSTALL') && AGENTO_WC_DELETE_SETTINGS_ON_UNINSTALL === true) {
    delete_option('agento_woocommerce_settings');
    $users = get_users(['fields' => 'ID']);
    foreach ($users as $user_id) {
        delete_transient('agento_wc_oauth_state_' . (int) $user_id);
    }
}
