<?php
/**
 * Plugin Name: chainsaw site
 * Description: Links to every place the app is available, the /download page, brand colour and hardening, from chainsaw.config.ts (docs/adr/0035). Settings are in chainsaw-site/site-config.json, written by `pnpm --filter @chainsaw/site config`.
 * Version: 0.1.0
 * License: GPL-2.0-or-later
 */

if (!defined('ABSPATH')) {
    exit;
}

/** The generated settings, or null before `pnpm --filter @chainsaw/site config` has run. */
function chainsaw_site_config(): ?array
{
    static $config = false;
    if ($config === false) {
        $file = __DIR__ . '/chainsaw-site/site-config.json';
        $config = is_readable($file) ? json_decode((string) file_get_contents($file), true) : null;
    }
    return is_array($config) ? $config : null;
}

/** [chainsaw_app_links]: a button per destination; a store without a listing yet says "Coming soon". */
add_shortcode('chainsaw_app_links', function (): string {
    $config = chainsaw_site_config();
    if (!$config) {
        return '';
    }
    $items = '';
    foreach ($config['links'] as $link) {
        $label = esc_html($link['label']);
        $id = esc_attr($link['destination']);
        if ($link['url']) {
            $items .= sprintf(
                '<li><a class="wp-element-button chainsaw-app-link" data-destination="%s" href="%s">%s</a></li>',
                $id,
                esc_url($link['url']),
                $label
            );
        } else {
            $items .= sprintf(
                '<li><span class="chainsaw-app-link is-soon" data-destination="%s" aria-disabled="true">%s <small>Coming soon</small></span></li>',
                $id,
                $label
            );
        }
    }
    return '<ul class="chainsaw-app-links">' . $items . '</ul>';
});

/** [chainsaw_download]: the newest Mac and Windows installers, read from the update feeds. */
add_shortcode('chainsaw_download', function (): string {
    $config = chainsaw_site_config();
    if (!$config) {
        return '';
    }
    wp_enqueue_script('chainsaw-download', plugins_url('chainsaw-site/download.js', __FILE__), [], '0.1.0', true);
    $html = '';
    foreach (['mac' => 'Mac', 'windows' => 'Windows'] as $key => $title) {
        $download = $config['downloads'][$key] ?? null;
        if (!$download) {
            continue;
        }
        $html .= sprintf(
            '<section id="%1$s" class="chainsaw-download" data-platform="%1$s" data-feed="%2$s" data-file="%3$s">'
            . '<h2>%4$s</h2><p class="chainsaw-download-status">Looking for the latest version…</p></section>',
            esc_attr($key),
            esc_url($download['feed']),
            esc_attr($download['file'] ?? ''),
            esc_html($title)
        );
    }
    if (!empty($config['downloads']['windows'])) {
        $html .= '<p class="chainsaw-download-note">Windows may warn about a new download for its first few weeks, until the app builds a reputation with Microsoft SmartScreen.</p>';
    }
    return $html;
});

/** [chainsaw_footer]: copyright and the legal pages. */
add_shortcode('chainsaw_footer', function (): string {
    $name = chainsaw_site_config()['name'] ?? get_bloginfo('name');
    $links = [];
    foreach (['support' => 'Support', 'privacy-policy' => 'Privacy', 'terms' => 'Terms'] as $slug => $label) {
        $page = get_page_by_path($slug);
        if ($page) {
            $links[] = sprintf('<a href="%s">%s</a>', esc_url(get_permalink($page)), esc_html($label));
        }
    }
    return sprintf('<p>© %s %s · %s</p>', esc_html(gmdate('Y')), esc_html($name), implode(' · ', $links));
});

/** The brand colour from chainsaw.config.ts, and the link buttons' layout. */
add_action('wp_head', function (): void {
    $brand = chainsaw_site_config()['brand']['primary'] ?? null;
    $css = '.chainsaw-app-links{list-style:none;padding:0;margin:2rem 0 0;display:flex;flex-wrap:wrap;gap:.75rem;justify-content:center;align-items:stretch}'
        . '.chainsaw-app-links li{margin:0;display:flex}'
        . '.chainsaw-app-link{display:inline-flex;align-items:center;gap:.5rem;padding:.7rem 1.2rem;border-radius:10px;line-height:1.25;text-decoration:none}'
        . '.chainsaw-app-link.is-soon{background:var(--wp--preset--color--subtle);color:var(--wp--preset--color--muted)}'
        . '.chainsaw-app-link small{font-size:.75rem;opacity:.85}'
        . '.chainsaw-download{padding:1.25rem 0;border-bottom:1px solid var(--wp--preset--color--subtle)}'
        . '.chainsaw-download-note{color:var(--wp--preset--color--muted);font-size:.875rem}';
    if (is_string($brand) && preg_match('/^#[0-9a-fA-F]{6}$/', $brand)) {
        $css = ':root{--chainsaw-brand:' . $brand . '}' . $css;
    }
    echo '<style id="chainsaw-site">' . $css . "</style>\n";
});

/**
 * The app's icon, made on the Assistant's Look step (docs/adr/0045) into the theme's assets
 * folder. WordPress's own Site Icon and Logo settings win when someone sets them in wp-admin.
 */
function chainsaw_site_asset(string $name): ?string
{
    return is_file(get_theme_file_path('assets/' . $name))
        ? get_theme_file_uri('assets/' . $name) . '?v=' . filemtime(get_theme_file_path('assets/' . $name))
        : null;
}

add_action('wp_head', function (): void {
    if (has_site_icon()) {
        return;
    }
    $icon = chainsaw_site_asset('icon.png');
    $touch = chainsaw_site_asset('apple-touch-icon.png');
    if ($icon) {
        printf('<link rel="icon" type="image/png" sizes="512x512" href="%s">' . "\n", esc_url($icon));
    }
    if ($touch) {
        printf('<link rel="apple-touch-icon" href="%s">' . "\n", esc_url($touch));
    }
});

add_filter('render_block_core/site-title', function (string $html): string {
    $logo = chainsaw_site_asset('icon.png');
    if (!$logo || has_custom_logo()) {
        return $html;
    }
    $img = sprintf(
        '<img class="chainsaw-logo" src="%s" alt="" width="32" height="32" style="vertical-align:middle;margin-right:.5rem;border-radius:22%%">',
        esc_url($logo)
    );
    // Inside the link to the home page, before the name.
    return preg_replace('/(<a\b[^>]*>)/', '$1' . $img, $html, 1) ?? $html;
});

/** PostHog page views (docs/adr/0006), when the server sets CHAINSAW_POSTHOG_KEY in wp-config. */
add_action('wp_head', function (): void {
    if (!defined('CHAINSAW_POSTHOG_KEY') || !CHAINSAW_POSTHOG_KEY) {
        return;
    }
    $host = chainsaw_site_config()['posthog']['host'] ?? 'https://us.i.posthog.com';
    printf(
        '<script async src="%s/static/array.js"></script><script>window.posthog=window.posthog||[];window.addEventListener("load",function(){if(window.posthog.init){window.posthog.init(%s,{api_host:%s,person_profiles:"identified_only"});}});</script>' . "\n",
        esc_url($host),
        wp_json_encode(CHAINSAW_POSTHOG_KEY),
        wp_json_encode($host)
    );
});

// Hardening (docs/adr/0021): no XML-RPC, no version in the page source.
add_filter('xmlrpc_enabled', '__return_false');
remove_action('wp_head', 'wp_generator');