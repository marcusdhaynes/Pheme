package com.somniel.pheme;
// Thin container: serves signed SUR slot, falls back to bundled assets.
// Phones/tablets/foldables (configChanges, no restart on fold) + Android TV
// (LEANBACK_LAUNCHER, D-pad focus via web TV layout hook ?sur-tv=1). UNCOMPILED here.
import android.app.Activity; import android.content.res.Configuration; import android.os.*;
import android.webkit.*; import java.io.*; import java.nio.file.Files; import java.util.*;
public class MainActivity extends Activity {
  private static final String HOST="appassets.androidplatform.net";
  static boolean local(android.net.Uri u){String p=u.getPath();return "https".equals(u.getScheme())&&HOST.equals(u.getHost())&&(u.getPort()==-1||u.getPort()==443)&&u.getUserInfo()==null&&p!=null&&p.startsWith("/assets/");}
  private WebView web; private SurUpdater sur; private final Handler h=new Handler(Looper.getMainLooper());
  @Override protected void onCreate(Bundle b){ super.onCreate(b);
    sur=new SurUpdater(this); sur.onBoot();
    web=new WebView(this);
    android.widget.FrameLayout root=new android.widget.FrameLayout(this); root.addView(web);
    root.setOnApplyWindowInsetsListener((v,i)->{ if(android.os.Build.VERSION.SDK_INT>=30){android.graphics.Insets bars=i.getInsets(android.view.WindowInsets.Type.systemBars()); v.setPadding(bars.left,bars.top,bars.right,bars.bottom);}else v.setPadding(i.getSystemWindowInsetLeft(),i.getSystemWindowInsetTop(),i.getSystemWindowInsetRight(),i.getSystemWindowInsetBottom()); return i; }); setContentView(root);
    WebSettings s=web.getSettings(); s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true);
    s.setAllowFileAccess(false); s.setAllowContentAccess(false); s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    web.setWebViewClient(new WebViewClient(){
      @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){
        android.net.Uri url=r.getUrl(); if(!HOST.equals(url.getHost()))return null;
        if(!local(url)||!"GET".equals(r.getMethod()))return blocked();
        String path=url.getPath(); if(path==null||!path.startsWith("/assets/")) return blocked();
        path=path.substring("/assets".length()); if(path.equals("/")) path="/index.html";
        if(path.contains("\\") || Arrays.asList(path.split("/")).contains("..")) return blocked();
        if(path.endsWith("/sw.js")) return resp("text/javascript",new ByteArrayInputStream(new byte[0])); // native no-op SW
        if(path.startsWith("/news/")){ // news NEVER in code bundle: live proxy, HTTP cache handles ETag
          try{ java.net.HttpURLConnection c=(java.net.HttpURLConnection)new java.net.URL(
              "https://marcusdhaynes.github.io/Pheme"+path).openConnection();
            c.setConnectTimeout(10000); c.setReadTimeout(20000); // no manual Accept-Encoding
            if(c.getResponseCode()==200) return resp("application/json",c.getInputStream());
          }catch(Exception ignored){} return null; }
        File slot=sur.activeSlot();
        try{ if(slot!=null){ File f=new File(slot,path.substring(1));
            if(f.getCanonicalPath().startsWith(slot.getCanonicalPath()+File.separator)&&f.isFile())
              return resp(mime(path),new FileInputStream(f)); return blocked(); }
          return resp(mime(path),getAssets().open("www"+path));
        }catch(Exception e){ return new WebResourceResponse("text/plain",null,404,"Not Found",Collections.emptyMap(),new ByteArrayInputStream(new byte[0])); } }
      @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){
        android.net.Uri u=r.getUrl(); String p=u.getPath();
        if(local(u))return false;
        if(r.isForMainFrame()&&r.hasGesture()&&"https".equals(u.getScheme()))try { startActivity(new android.content.Intent(android.content.Intent.ACTION_VIEW,u)); }catch(android.content.ActivityNotFoundException ignored){}
        return true;
      }
      @Override public void onPageFinished(WebView v,String u){ if(u!=null&&local(android.net.Uri.parse(u))&&sur.provisional()) scheduleHealth(); }
    });
    boolean tv=(getResources().getConfiguration().uiMode&Configuration.UI_MODE_TYPE_MASK)==Configuration.UI_MODE_TYPE_TELEVISION;
    web.loadUrl("https://"+HOST+"/assets/index.html"+(tv?"?sur-tv=1":""));
    sur.checkAsync(); // staged update applies next launch; silent, no ribbon
  }
  void scheduleHealth(){ long t=sur.healthTimeoutMs();
    h.postDelayed(()->{String u=web.getUrl();if(u==null||!local(android.net.Uri.parse(u))||!sur.provisional())return;web.evaluateJavascript(
      "(document.readyState!=='loading'&&typeof window.PHEME_NEWS==='object')",ok->{
        if("true".equals(ok)) sur.healthOk();
        else { sur.rollback(); web.reload(); } });},Math.min(t,8000)); }
  @Override protected void onResume(){ super.onResume(); if(sur!=null) sur.checkAsync(); } // throttled inside
  static WebResourceResponse blocked(){return new WebResourceResponse("text/plain",null,404,"Not Found",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));}
  @Override public void onBackPressed(){if(web.canGoBack())web.goBack();else super.onBackPressed();}
  @Override public void onDestroy(){h.removeCallbacksAndMessages(null);web.destroy();super.onDestroy();}
  static WebResourceResponse resp(String m,InputStream in){ return new WebResourceResponse(m,"utf-8",in); }
  static String mime(String p){ if(p.endsWith(".html"))return"text/html"; if(p.endsWith(".js"))return"text/javascript";
    if(p.endsWith(".css"))return"text/css"; if(p.endsWith(".json")||p.endsWith(".webmanifest"))return"application/json";
    if(p.endsWith(".svg"))return"image/svg+xml"; if(p.endsWith(".png"))return"image/png";
    if(p.endsWith(".webp"))return"image/webp"; return"application/octet-stream"; }
}
