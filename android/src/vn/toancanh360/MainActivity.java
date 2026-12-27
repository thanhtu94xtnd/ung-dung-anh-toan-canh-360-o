package vn.toancanh360;

import android.Manifest;
import android.app.Activity;
import android.content.ContentValues;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.WindowManager;
import android.webkit.*;
import java.io.*;
import java.util.Collections;

/** Vỏ Android cho ứng dụng web trong assets/web. Không xin quyền Internet: mọi thứ chạy trong máy. */
public class MainActivity extends Activity {
  private static final String HOST = "appassets.androidplatform.net"; // tên miền ảo, để trang có ngữ cảnh bảo mật dùng camera
  private WebView web;
  private PermissionRequest pending;

  @Override protected void onCreate(Bundle b) {
    super.onCreate(b);
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    web = new WebView(this);
    web.setBackgroundColor(0xff07595f);
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setMediaPlaybackRequiresUserGesture(false);
    s.setAllowFileAccess(false);
    s.setTextZoom(100);
    web.addJavascriptInterface(new Host(), "NativeHost");
    web.setWebViewClient(new WebViewClient() {
      @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
        Uri u = r.getUrl();
        if ("blob".equals(u.getScheme()) || "data".equals(u.getScheme())) return null;
        String p = u.getPath();
        if (HOST.equals(u.getHost()) && p != null && !p.contains("..")) try {
          String type = p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : "text/html";
          return new WebResourceResponse(type, "utf-8", getAssets().open("web" + p));
        } catch (IOException ignored) { }
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", Collections.<String, String>emptyMap(), new ByteArrayInputStream(new byte[0]));
      }
      @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return !HOST.equals(r.getUrl().getHost()); }
      @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { recreate(); return true; } // hết bộ nhớ: mở lại thay vì sập
    });
    web.setWebChromeClient(new WebChromeClient() {
      @Override public void onPermissionRequest(PermissionRequest r) {
        boolean cam = HOST.equals(r.getOrigin().getHost()) && r.getResources().length == 1 && PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r.getResources()[0]);
        if (!cam) { r.deny(); return; }
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) r.grant(r.getResources());
        else { pending = r; requestPermissions(new String[] { Manifest.permission.CAMERA }, 1); }
      }
    });
    setContentView(web);
    web.loadUrl("https://" + HOST + "/index.html");
  }

  @Override public void onRequestPermissionsResult(int code, String[] p, int[] g) {
    if (pending == null) return;
    if (g.length > 0 && g[0] == PackageManager.PERMISSION_GRANTED) pending.grant(pending.getResources()); else pending.deny();
    pending = null;
  }

  @Override public void onBackPressed() {
    web.evaluateJavascript("(()=>{const h=i=>document.getElementById(i).hidden;if(!h('keep')){document.getElementById('kx').click();return 1}if(!h('view')){document.getElementById('vx').click();return 1}if(!h('cap')){document.getElementById('quit').click();return 1}return h('work')?0:1})()",
        r -> { if (!"1".equals(r)) finish(); });
  }
  @Override protected void onPause() { super.onPause(); web.onPause(); }
  @Override protected void onResume() { super.onResume(); web.onResume(); }
  @Override protected void onDestroy() { web.destroy(); super.onDestroy(); }

  /** Lưu JPEG vào Thư viện ảnh, nhận dữ liệu theo từng mảnh base64. */
  private class Host {
    private Uri uri; private OutputStream out; private boolean ok; private String why = "";
    @JavascriptInterface public synchronized String error() { return why; }
    @JavascriptInterface public synchronized void begin(String name) {
      ok = false; why = ""; uri = null;
      try {
        ContentValues v = new ContentValues();
        v.put(MediaStore.Images.Media.DISPLAY_NAME, name.replaceAll("[^A-Za-z0-9._-]", "_"));
        v.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
        v.put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/ToanCanh360");
        v.put(MediaStore.Images.Media.IS_PENDING, 1);
        uri = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
        out = getContentResolver().openOutputStream(uri); ok = out != null;
      } catch (Exception e) { ok = false; why = "" + e; }
    }
    @JavascriptInterface public synchronized void chunk(String b64) {
      if (ok) try { out.write(Base64.decode(b64, Base64.DEFAULT)); } catch (Exception e) { ok = false; why = "" + e; }
    }
    @JavascriptInterface public synchronized boolean end() {
      try { if (out != null) out.close(); } catch (IOException e) { ok = false; why = "" + e; }
      out = null; if (uri == null) return false;
      if (ok) { ContentValues v = new ContentValues(); v.put(MediaStore.Images.Media.IS_PENDING, 0); getContentResolver().update(uri, v, null, null); }
      else getContentResolver().delete(uri, null, null);
      uri = null; return ok;
    }
  }
}
