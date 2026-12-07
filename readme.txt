=== Agento AI Connector for WooCommerce ===
Contributors: agentoai
Tags: ai-chatbot, woocommerce, customer-support, product-sync, sales-analytics
Requires at least: 6.5
Tested up to: 7.1
Requires PHP: 7.4
Requires Plugins: woocommerce
Stable tag: 1.0.0
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Connect WooCommerce to Agento AI, add an intelligent chatbot, and sync products and orders automatically.

== Description ==

Agento connects your WordPress and WooCommerce store to the Agento AI platform. Add an intelligent chatbot to your website and give it access to the product information you choose to sync. Manage the connection, product synchronization, order data, shipment tracking codes, account notifications, and AI-assisted sales reports from your WordPress dashboard.

Agento is a hosted SaaS platform. The plugin provides the WordPress and WooCommerce integration; chatbot conversations and AI processing are handled by the Agento service.

**You can connect the plugin to an Agento free account.** Agento also offers paid plans for businesses that need additional usage or service capacity. A paid plan is not required to install or activate this plugin. Plan features, usage limits, and account entitlements are managed by the Agento service.

= Key features =

* **AI chatbot integration:** Connect your store to Agento and display your Agento chatbot on your website.
* **Secure account connection:** Authorize your store through your Agento account. The connection credential is stored in your WordPress options and is not exposed in the public page configuration.
* **Chatbot display settings:** Enable or disable the chatbot, choose its bottom-left or bottom-right position, adjust its horizontal and vertical offsets, and control its visibility on desktop and mobile devices.
* **Product synchronization:** Select published WooCommerce products and send their product information to Agento so your connected AI agent can use the synchronized catalog as product knowledge.
* **Order synchronization:** Optionally send paid WooCommerce orders in processing or completed status to Agento for order-related features and sales reporting. Synchronization is disabled by default and must be enabled by the store administrator.
* **Optional customer details:** Choose whether customer contact and address details should be included with synchronized orders.
* **Historical order synchronization:** Start a background synchronization of paid orders created in the last 90 days and currently in processing or completed status from the plugin dashboard.
* **AI-assisted sales reports:** View available sales summaries, daily sales information, recent orders, and AI-influenced sales metrics provided by your Agento account.
* **Shipment tracking codes:** Save a shipment tracking code to a WooCommerce order. The code is included when that order is synchronized with Agento.
* **Account notifications:** View notifications from your Agento account in the WordPress dashboard.

= How it works =

1. Create or sign in to your Agento account.
2. Install and activate this plugin on a WordPress site with WooCommerce installed.
3. Open **Agento** in your WordPress dashboard and connect your store through the Agento account portal.
4. Choose the products you want to synchronize.
5. Configure chatbot display and order synchronization settings.
6. Manage your chatbot, knowledge, account, and plan through Agento.

A publicly accessible HTTPS website is required for the domain-bound connection. Localhost and private network addresses are not accepted by the connection service.

= A free Agento account is available =

The plugin can be connected to an Agento account using the free plan. You can continue using the free plan or choose a paid Agento plan if you need more capacity or additional service features. Plan availability and usage limits are determined by your Agento account and are not enforced through a paid plugin license.

= External service =

This plugin connects to the Agento hosted service to provide its main functionality.

**Service:** Agento AI  
**Website:** https://www.agentoai.app/  
**Account portal:** https://my.agentoai.app/  
**Terms:** https://www.agentoai.app/terms-of-use 
**Privacy policy:** https://www.agentoai.app/privacy-policy

The plugin sends requests to Agento when you connect your store, check connection status, synchronize selected products or orders, retrieve account notifications and sales reports, or when a visitor uses the chatbot.

Depending on the features you enable and use, information sent to Agento may include:

* Your website's URL/domain and the store connection credential.
* Product information you select for synchronization, such as product identifiers, names, descriptions, prices, attributes, stock information, categories, and product page URLs.
* Order information required for synchronization, such as order identifiers and numbers, totals, currency, status, order date, payment method, tracking code, and purchased product details.
* Customer name, phone number, email address, and billing address only when the optional customer-data synchronization setting is enabled.
* Chat messages and conversation data submitted through the chatbot.
* The chatbot visitor's IP address and browser user-agent information, which the plugin forwards to Agento with chatbot requests.
* Technical request data required to authenticate and process API requests.

The plugin communicates with the Agento API over HTTPS. The store connection credential is used for server-to-server requests and is not included in the public chatbot configuration.

Agento processes the information it receives to provide chatbot responses, product knowledge, order-related features, account services, and reporting. Your use of the Agento service is also subject to Agento's applicable terms and privacy information available through its website and account portal.

The plugin does not send customer contact and address fields with synchronized orders unless you enable the optional customer-data setting. Review your store's privacy policy and obtain any consent or authorization required for the data you choose to process or share.

== Installation ==

= Requirements =

* WordPress 6.5 or later.
* PHP 7.4 or later.
* WooCommerce installed and activated.
* A publicly accessible website using HTTPS.
* An Agento account (the free plan can be used).

= Install from the WordPress dashboard =

1. In your WordPress dashboard, go to **Plugins > Add New**.
2. Search for **Agento AI Connector for WooCommerce**.
3. Select **Install Now**, then **Activate**.
4. Open **Agento AI Connector for WooCommerce** from the WordPress dashboard menu.
5. Select the option to connect your store.
6. Sign in to your Agento account, choose the agent for your store, and approve the connection.
7. Return to WordPress and configure the plugin settings.

= Manual installation =

1. Upload the `agento-ai-connector-for-woocommerce` folder to the `/wp-content/plugins/` directory, or upload the plugin ZIP through **Plugins > Add New > Upload Plugin**.
2. Activate the plugin from the **Plugins** page.
3. Open **Agento** in your WordPress dashboard and connect your store.
4. Configure chatbot display, product synchronization, and order synchronization settings.

= After activation =

* Connect the store to an Agento agent through the account portal.
* Select the products you want to add to your agent's product knowledge.
* Enable order synchronization if you want order information to be sent to Agento.
* Enable customer-data synchronization only if you need those fields for the supported Agento features.
* Configure the chatbot's position and desktop/mobile visibility.

== Frequently Asked Questions ==

= Do I need a paid Agento subscription to use this plugin? =

No. You can connect the plugin to an Agento account on the free plan. Agento also offers paid plans for accounts that need additional usage or service capacity. Your plan and applicable limits are managed by Agento.

= Does this plugin work without an Agento account? =

No. The plugin is an integration for the Agento AI platform. You need an Agento account and a connected agent to use its chatbot, product knowledge, synchronization, and account features.

= Does the plugin include its own AI model? =

No. The plugin connects your WooCommerce store to the hosted Agento platform. Chatbot conversations and AI processing are provided by Agento.

= How do I connect my store? =

Open **Agento** in your WordPress dashboard and use the connection option. Sign in to your Agento account, select the agent you want to connect to the store, and approve the domain connection. The connection credential is stored in your WordPress site.

= Can I display the chatbot only on desktop or only on mobile? =

Yes. In the plugin settings, you can enable or disable chatbot visibility separately for desktop and mobile devices. You can also choose its bottom-left or bottom-right position and adjust its offsets.

= How do I add products to my agent's knowledge? =

Open the **Products** section under Agento in your WordPress dashboard. Select the published WooCommerce products you want to synchronize and submit the synchronization request. The plugin processes products in batches, with the applicable catalog limit determined by your Agento account.

= Are all products synchronized automatically? =

No. You choose which published products to synchronize from the plugin's Products section. The plugin sends the selected product information to Agento.

= Does the plugin synchronize WooCommerce orders? =

The plugin can send paid WooCommerce orders in processing or completed status to Agento when order synchronization is enabled in the settings. It is disabled by default. The background synchronization includes eligible orders created in the 90 days before it starts. Pending, on-hold, cancelled, failed, and refunded orders are not sent, including subsequent status changes to those states.

= Does the plugin send customer personal information? =

Customer contact and billing address fields are optional. They are included with synchronized orders only when you enable the customer-data synchronization setting. Other order and product information required for the integration may still be sent. Review the External service section above and your privacy obligations before enabling synchronization.

= Can I disable order synchronization? =

Yes. You can turn off order synchronization in the Agento settings in your WordPress dashboard.

= What is the AI-assisted sales report? =

The sales section displays reporting data returned by your Agento account, including available order totals, revenue summaries, and metrics about sales associated with AI conversations. The reports depend on the data synchronized with Agento and the features available to your account.

= Can I add a shipment tracking code to an order? =

Yes. The plugin adds a shipment tracking code field to the WooCommerce order administration screen. When the order is synchronized with Agento, the tracking code is included in the order data.

= Why is an HTTPS website required? =

The store connection is domain-bound and the plugin communicates with Agento through secure HTTPS requests. The connection service does not accept localhost or private network addresses.

= The connection test failed. What should I check? =

Confirm that your site is publicly accessible over HTTPS, that the store is connected to the correct Agento account and agent, and that your hosting provider allows outbound HTTPS requests to `api.agentoai.app`. Then use the plugin's connection test again.

= Does the plugin support WooCommerce High-Performance Order Storage (HPOS)? =

The plugin declares compatibility with WooCommerce High-Performance Order Storage (HPOS). Keep WordPress and WooCommerce updated and test the integration in your own environment before deploying it on a production store.

= Where can I get help? =

For Agento account and service questions, visit https://www.agentoai.app/ or sign in to https://my.agentoai.app/. For plugin-specific support, use the support channel provided on the plugin's WordPress.org page.

== Privacy ==

This plugin connects to the Agento service and sends data needed for the features you use. This can include your site domain, synchronized product and order information, chatbot conversation data, and visitor IP address and browser user-agent information associated with chatbot requests.

Customer contact and billing address details are sent with synchronized orders only if the optional customer-data synchronization setting is enabled.

If you use the chatbot or synchronization features, update your site's privacy policy to explain the data processed by your site and shared with Agento. You should also make sure you have an appropriate legal basis and any required consent for that processing.

== Changelog ==

= 1.0.0 =
* Current plugin version.

== Upgrade Notice ==

= 1.0.0 =
This release provides the Agento WooCommerce integration, including chatbot display, product and order synchronization, sales reports, notifications, and shipment tracking code support.
