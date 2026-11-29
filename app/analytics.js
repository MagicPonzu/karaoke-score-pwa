// 計測の失敗は記録の保存や画面の操作に影響させない。
export function createAnalytics({ measurementId, window, document }) {
  let started = false;
  let send = null;
  return {
    start() {
      if (started || !/^G-[A-Z0-9]+$/.test(measurementId)) return;
      started = true;
      try {
        window.dataLayer = window.dataLayer || [];
        const gtag = function () {
          window.dataLayer.push(arguments);
        };
        window.gtag = gtag;
        gtag("js", new Date());
        // URLの検索文字列や曲の内容は送らず、固定のアプリURLを使用。
        gtag("config", measurementId, {
          send_page_view: false,
          allow_google_signals: false,
          allow_ad_personalization_signals: false,
          page_location: window.location.origin + window.location.pathname,
          page_title: "カラオケ記録",
          page_referrer: "",
        });
        const script = document.createElement("script");
        script.async = true;
        script.src =
          "https://www.googletagmanager.com/gtag/js?id=" + measurementId;
        document.head.append(script);
        send = gtag;
        gtag("event", "page_view");
        gtag("event", "app_open");
      } catch {
        send = null;
      }
    },
    recordAdded() {
      try {
        send?.("event", "record_added");
      } catch {
        /* 集計失敗時も保存を継続 */
      }
    },
  };
}
