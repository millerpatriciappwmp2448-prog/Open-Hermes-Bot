import { PPTXJS_CSS, PPTXJS_UMD_JS } from '../assets/pptxjsBundle';

function escapeHtmlText(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Build self-contained offline HTML using MIT @meshesha/pptxjs@2.0.0
 * to render a local .pptx presentation inside WKWebView with full shapes/tables/charts.
 */
export function buildPptxViewerHtml(base64Data: string, title?: string): string {
  const cleanB64 = String(base64Data || '').replace(/[^A-Za-z0-9+/=]/g, '');
  const safeTitle = escapeHtmlText(title || 'Presentation');
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=5.0, minimum-scale=1.0, user-scalable=yes, viewport-fit=cover" />
  <meta name="color-scheme" content="only light" />
  <title>${safeTitle}</title>
  <style>
${PPTXJS_CSS}
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      min-height: 100%;
      background: #EFECE6;
      color: #201A15;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", sans-serif;
      -webkit-text-size-adjust: 100%;
    }
    #stage {
      width: 100%;
      padding: 12px 10px 28px;
    }
    #slides {
      width: 100%;
      margin: 0 auto;
    }
    #slides .pptx-slide-wrapper,
    #slides .slide {
      border-radius: 10px;
      box-shadow: 0 2px 10px rgba(32, 26, 21, 0.12);
      overflow: hidden;
      background: transparent;
    }
    #status {
      padding: 28px 16px;
      text-align: center;
      font-size: 13px;
      color: #6B6258;
    }
    #status.hidden { display: none; }
    #status.error { color: #B33A2E; }
  </style>
</head>
<body>
  <div id="status">正在渲染幻灯片…</div>
  <div id="stage"><div id="slides"></div></div>
  <script>
${PPTXJS_UMD_JS}
  </script>
  <script>
    (function () {
      var b64 = ${JSON.stringify(cleanB64)};
      var statusEl = document.getElementById('status');
      function postMsg(obj) {
        try {
          if (window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === 'function') {
            window.ReactNativeWebView.postMessage(JSON.stringify(obj));
          }
        } catch (_) {}
      }
      function fail(msg) {
        if (statusEl) {
          statusEl.className = 'error';
          statusEl.textContent = msg || 'PPTX 渲染失败';
        }
        postMsg({ event: 'error', message: String(msg || 'render_failed') });
      }
      if (!b64) {
        fail('Empty PPTX payload');
        return;
      }
      if (!window.PPTXjs || typeof window.PPTXjs.PptxViewer !== 'function') {
        fail('PPTXjs runtime unavailable');
        return;
      }
      try {
        var bin = atob(b64);
        var len = bin.length;
        var bytes = new Uint8Array(len);
        for (var i = 0; i < len; i++) {
          bytes[i] = bin.charCodeAt(i);
        }
        var viewer = new window.PPTXjs.PptxViewer('#slides', {
          mode: 'list',
          scale: 'fit',
          gap: 14,
          showProgress: true,
          incremental: true,
        });
        viewer.on('load', function (payload) {
          if (statusEl) statusEl.className = 'hidden';
          var count = (payload && payload.presentation && Array.isArray(payload.presentation.slides))
            ? payload.presentation.slides.length
            : viewer.slideCount;
          postMsg({ event: 'ready', slideCount: Number(count || 0) });
        });
        viewer.on('error', function (payload) {
          var errMsg = payload && payload.error && payload.error.message ? payload.error.message : 'PPTX load error';
          fail(errMsg);
        });
        Promise.resolve(viewer.load(bytes)).catch(function (err) {
          fail(err && err.message ? err.message : String(err || 'load failed'));
        });
      } catch (err) {
        fail(err && err.message ? err.message : String(err || 'init failed'));
      }
    })();
  </script>
</body>
</html>`;
}
