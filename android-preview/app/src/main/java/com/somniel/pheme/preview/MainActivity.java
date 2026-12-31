package com.somniel.pheme.preview;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import java.io.*;
import java.util.Collections;
import android.webkit.*;
import androidx.webkit.WebViewAssetLoader;
public final class MainActivity extends Activity {
    private static final String HOST="appassets.androidplatform.net";
    WebView content;
    private SurUpdater sur;
    private final Handler health=new Handler(Looper.getMainLooper());
    private volatile boolean servedSignedIndex;
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        if(SurUpdater.CHANNEL.enabled){sur=new SurUpdater(this);sur.onBoot();}
        content=new WebView(this);
        if(sur!=null)content.addJavascriptInterface(new ContentUpdateMode(),"PhemeContentUpdater");
        WebSettings s=content.getSettings();
        s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false); s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        WebViewAssetLoader assets=new WebViewAssetLoader.Builder()
            .addPathHandler("/assets/",new WebViewAssetLoader.AssetsPathHandler(this)).build();
        // Preserve the original asset loader, origin, bundled runtime news and
        // offline behavior. Only a verified v2 slot may replace the signed paths.
        if(sur!=null){
            ServiceWorkerController.getInstance().setServiceWorkerClient(new ServiceWorkerClient(){
                @Override public WebResourceResponse shouldInterceptRequest(WebResourceRequest request){
                    return localResponse(assets,request);
                }
            });
        }
        content.setWebViewClient(new WebViewClient(){
            @Override public WebResourceResponse shouldInterceptRequest(WebView view,WebResourceRequest request) {
                return sur==null?assets.shouldInterceptRequest(request.getUrl()):localResponse(assets,request);
            }
            @Override public void onPageFinished(WebView view,String url){
                if(sur!=null&&url!=null&&isLocal(Uri.parse(url))&&sur.provisional())scheduleHealth();
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest request) {
                Uri u=request.getUrl();
                if ("https".equals(u.getScheme()) && HOST.equals(u.getHost()) && u.getPath()!=null && u.getPath().startsWith("/assets/")) return false;
                if (request.isForMainFrame() && request.hasGesture() && "https".equals(u.getScheme())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW,u)); }
                    catch(ActivityNotFoundException ignored) { }
                }
                return true;
            }
        });
        android.widget.FrameLayout root=new android.widget.FrameLayout(this);
        root.addView(content);
        // targetSdk 35 enforces edge-to-edge: keep web content clear of the status/navigation bars.
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            int left, top, right, bottom;
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets bars = insets.getInsets(android.view.WindowInsets.Type.systemBars());
                left = bars.left; top = bars.top; right = bars.right; bottom = bars.bottom;
            } else {
                left = insets.getSystemWindowInsetLeft(); top = insets.getSystemWindowInsetTop();
                right = insets.getSystemWindowInsetRight(); bottom = insets.getSystemWindowInsetBottom();
            }
            v.setPadding(left, top, right, bottom);
            return insets;
        });
        setContentView(root);
        content.loadUrl("https://"+HOST+"/assets/index.html");
        if(sur!=null)sur.checkAsync();
    }
    // Read-only capability marker; cannot query accounts or trigger native actions.
    public static final class ContentUpdateMode { @JavascriptInterface public boolean enabled(){return true;} }
    private static boolean isLocal(Uri uri){
        return "https".equals(uri.getScheme())&&HOST.equals(uri.getHost())&&(uri.getPort()==-1||uri.getPort()==443)&&uri.getUserInfo()==null&&uri.getPath()!=null&&uri.getPath().startsWith("/assets/");
    }
    private WebResourceResponse localResponse(WebViewAssetLoader assets,WebResourceRequest request){
        Uri uri=request.getUrl();
        if(!isLocal(uri))return assets.shouldInterceptRequest(uri);
        if(!"GET".equals(request.getMethod()))return blocked();
        String path=uri.getPath().substring("/assets/".length());
        if(path.isEmpty())path="index.html";
        if(!SurUpdater.SIGNED_PATHS.contains(path)||sur.activeSlot()==null)return assets.shouldInterceptRequest(uri);
        try{
            File root=sur.activeSlot(),file=new File(root,path);
            if(!file.getCanonicalPath().startsWith(root.getCanonicalPath()+File.separator)||!file.isFile())return blocked();
            FileInputStream body=new FileInputStream(file);
            if(path.equals("index.html"))servedSignedIndex=true;
            return new WebResourceResponse(mime(path),"utf-8",body);
        }catch(IOException e){return blocked();}
    }
    private void scheduleHealth(){
        health.postDelayed(()->{
            String url=content.getUrl();
            if(sur==null||url==null||!isLocal(Uri.parse(url))||!sur.provisional())return;
            content.evaluateJavascript("(document.readyState!=='loading'&&typeof window.PHEME_NEWS==='object')",ok->{
                if(servedSignedIndex&&"true".equals(ok))sur.healthOk();
                else{sur.rollback();servedSignedIndex=false;content.reload();}
            });
        },Math.min(sur.healthTimeoutMs(),8000));
    }
    private static WebResourceResponse blocked(){return new WebResourceResponse("text/plain",null,404,"Not Found",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));}
    private static String mime(String p){if(p.endsWith(".html"))return"text/html";if(p.endsWith(".css"))return"text/css";if(p.endsWith(".js"))return"text/javascript";if(p.endsWith(".json")||p.endsWith(".webmanifest"))return"application/json";if(p.endsWith(".svg"))return"image/svg+xml";return"application/octet-stream";}
    @Override protected void onResume(){super.onResume();if(sur!=null)sur.checkAsync();}
    @Override public void onBackPressed() { if (content.canGoBack()) content.goBack(); else super.onBackPressed(); }
    @Override public void onDestroy() { health.removeCallbacksAndMessages(null);content.destroy();super.onDestroy(); }
}
