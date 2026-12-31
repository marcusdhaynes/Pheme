package com.somniel.pheme.preview;
// SUR schema-2 updater (fresh, 2026-12-21). Five reconciled edits applied:
// stable.json URL; files[]+blobBaseUrl; NO manual Accept-Encoding (HttpURLConnection
// auto-gzip only when header left alone); persisted buildNumber+installId;
// health timeout from manifest. Plus persisted backoff + bundled releaseId stamp.
// Signature-before-trust, ECDSA P-256 DER, delta objects, provisional boot,
// rollback+quarantine. No service/timer/wakelock: launch/resume only. UNCOMPILED here.
import android.content.*;
import android.net.*;
import android.util.Base64;
import org.json.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.*;
import java.security.spec.X509EncodedKeySpec;
import java.text.SimpleDateFormat;
import java.util.*;

public final class SurUpdater {
  static final SurChannel CHANNEL=SurChannel.select(BuildConfig.SUR_V2_ENABLED,BuildConfig.SUR_V2_PUBLIC_KEY_B64,BuildConfig.SUR_V2_OTHER_PINS_B64);
  static final String MANIFEST_URL=CHANNEL.manifestUrl;
  static final String KEY_ID=CHANNEL.keyId;
  static final String PUBLIC_KEY_B64=CHANNEL.pin;
  static final long THROTTLE = 60_000L, BACKOFF_MAX = 6L*3600_000, STORAGE_RESERVE = 16L<<20;
  private static final java.util.concurrent.atomic.AtomicBoolean CHECKING=new java.util.concurrent.atomic.AtomicBoolean();
  private final Context ctx; private final SharedPreferences p; private final File root;
  private volatile String bootSlotId, bootPendingId;
  private volatile File bootSlot;
  public SurUpdater(Context c){ ctx=c.getApplicationContext(); p=c.getSharedPreferences(CHANNEL.stateName,0);
    root=new File(c.getFilesDir(),CHANNEL.storageName); new File(root,"objects").mkdirs(); new File(root,"slots").mkdirs();
    if(!p.contains("installId")) p.edit().putString("installId",UUID.randomUUID().toString())
      .putString("current",BuildConfig.BUNDLED_RELEASE_ID).putInt("buildNumber",BuildConfig.BUNDLED_BUILD).apply();
    bootSlotId=p.getString("current",""); bootSlot=completedSlot(bootSlotId); }

  private File completedSlot(String id){
    if(!CHANNEL.enabled)return null;
    File s=new File(new File(root,"slots"),id); return new File(s,".complete").isFile()?s:null;
  }
  public File activeSlot(){ return bootSlot; }
  public long healthTimeoutMs(){ return p.getLong("healthTimeoutMs",8000); }
  private boolean pending(){ return p.contains("provisional"); }
  // Only the release actually selected at boot can be health-confirmed.
  public boolean provisional(){ String id=bootPendingId; return id!=null&&id.equals(bootSlotId)&&id.equals(p.getString("provisional","")); }
  public void onBoot(){
    bootPendingId=null; bootSlotId=p.getString("current",""); bootSlot=completedSlot(bootSlotId);
    if(pending()){
      String id=p.getString("provisional",""); File slot=completedSlot(id);
      if(slot==null||p.getBoolean("provisionalBooted",false)){ rollbackPending(id); return; }
      bootSlotId=id; bootSlot=slot; bootPendingId=id;
      if(!p.edit().putBoolean("provisionalBooted",true).commit()){rollbackPending(id);return;}
    }
  }
  public void healthOk(){
    String id=bootPendingId;
    if(id!=null&&provisional()){
      p.edit().putString("current",id).putInt("buildNumber",p.getInt("pendingBuild",0))
       .remove("provisional").remove("provisionalBooted").commit();
      bootPendingId=null;
    }
  }
  public void rollback(){ if(provisional()) rollbackPending(bootPendingId); }
  private void rollbackPending(String bad){
    if(!bad.equals(p.getString("provisional","")))return;
    Set<String> q=new HashSet<>(p.getStringSet("quarantine",Collections.emptySet())); if(!bad.isEmpty())q.add(bad);
    p.edit().putStringSet("quarantine",q).remove("provisional").remove("provisionalBooted").remove("etag").apply();
    bootPendingId=null; bootSlotId=p.getString("current",""); bootSlot=completedSlot(bootSlotId);
  }

  public void checkAsync(){ if(!CHANNEL.enabled||!CHECKING.compareAndSet(false,true))return; new Thread(()->{ try{check();}catch(Exception e){fail();}finally{CHECKING.set(false);} },"sur").start(); }
  void fail(){ int n=p.getInt("failures",0)+1;
    p.edit().putInt("failures",n).putLong("backoffUntil",
      System.currentTimeMillis()+Math.min(BACKOFF_MAX,60_000L<<(Math.min(n-1,10)))).apply(); }

  public synchronized String check() throws Exception {
    if(!CHANNEL.enabled)return "disabled-channel";
    if(pending()) return "pending-boot";
    long now=System.currentTimeMillis();
    if(now-p.getLong("lastCheck",0)<THROTTLE) return "throttled";
    if(now<p.getLong("backoffUntil",0)) return "backoff";
    ConnectivityManager cm=(ConnectivityManager)ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
    if(cm!=null && cm.getActiveNetwork()==null)return "offline";
    HttpURLConnection c=(HttpURLConnection)new URL(MANIFEST_URL).openConnection();
    c.setInstanceFollowRedirects(false); c.setConnectTimeout(10000); c.setReadTimeout(15000);
    try {
    String etag=p.getString("etag",null); if(etag!=null) c.setRequestProperty("If-None-Match",etag);
    // deliberately NO Accept-Encoding header
    if(c.getResponseCode()==304){ p.edit().putLong("lastCheck",now).putInt("failures",0).apply(); return "304"; }
    if(c.getResponseCode()!=200){ fail(); return "http"; }
    byte[] raw; try(InputStream in=c.getInputStream()){raw=readAll(in,256*1024);}
    JSONObject m=new JSONObject(new String(raw,StandardCharsets.UTF_8));
    if(!verify(m) || !valid(m)){ fail(); return "untrusted"; }
    String gate=gates(m,now); if(gate!=null){ p.edit().putLong("lastCheck",now).apply(); return "gated:"+gate; }
    String id=m.getString("releaseId");
    if(id.equals(p.getString("current",""))){ store(c,now); return "current"; }
    if(p.getStringSet("quarantine",Collections.emptySet()).contains(id)) return "quarantined";
    JSONArray files=m.getJSONArray("files"); long delta=0; List<JSONObject> missing=new ArrayList<>();
    Set<String> queued=new HashSet<>();
    File objects=new File(root,"objects");
    for(int i=0;i<files.length();i++){ JSONObject f=files.getJSONObject(i);String hash=f.getString("sha256");
      if(!validObject(new File(objects,hash),f)&&queued.add(hash)){
        missing.add(f); long size=f.getLong("sizeBytes");File partial=new File(objects,hash+".partial");
        long reusable=partial.isFile()&&partial.length()<size?partial.length():0;
        delta=Math.addExact(delta,size-reusable);
      } }
    // No fixed update/per-object/cellular cap. Reserve real disk for missing
    // objects plus the complete next slot, leaving slack for normal app writes.
    long need=Math.addExact(delta,m.getLong("totalSizeBytes"));
    if(!SurObjectIO.hasSpace(root.getUsableSpace(),need,STORAGE_RESERVE))return "deferred-storage";
    for(JSONObject f:missing){
      String hash=f.getString("sha256");File object=new File(objects,hash),partial=new File(objects,hash+".partial");
      long size=f.getLong("sizeBytes");
      if(partial.length()>size)Files.deleteIfExists(partial.toPath());
      if(partial.isFile()&&partial.length()==size){
        if(validObject(partial,f)){SurObjectIO.promote(partial,object);continue;}
        Files.deleteIfExists(partial.toPath());
      }
      long start=partial.isFile()?partial.length():0;
      HttpURLConnection b=(HttpURLConnection)new URL(m.getString("blobBaseUrl")+hash).openConnection();
      try{
        b.setInstanceFollowRedirects(false); b.setConnectTimeout(10000); b.setReadTimeout(30000);
        b.setRequestProperty("Accept-Encoding","identity");
        if(start>0)b.setRequestProperty("Range","bytes="+start+"-");
        int code=b.getResponseCode();
        if(code==200){start=0;} // compatible server: restart from zero, no mixed bytes
        else if(code!=206||!SurObjectIO.validRange(b.getHeaderField("Content-Range"),start,size)){fail();return "blob-http";}
        String encoding=b.getHeaderField("Content-Encoding");
        if(encoding!=null&&!"identity".equalsIgnoreCase(encoding)){fail();return "blob-encoding";}
        try(InputStream in=b.getInputStream()){SurObjectIO.appendExact(in,partial,start,size);}
        if(!validObject(partial,f)){Files.deleteIfExists(partial.toPath());fail();return "corrupt";}
        SurObjectIO.promote(partial,object);
      }finally{b.disconnect();}
    }
    File slot=new File(new File(root,"slots"),id); slot.mkdirs(); Files.deleteIfExists(new File(slot,".complete").toPath());
    for(int i=0;i<files.length();i++){ JSONObject f=files.getJSONObject(i);
      File dst=new File(slot,f.getString("path"));
      if(!dst.getCanonicalPath().startsWith(slot.getCanonicalPath()+File.separator)){ fail(); return "escape"; }
      dst.getParentFile().mkdirs();
      Files.copy(new File(new File(root,"objects"),f.getString("sha256")).toPath(),dst.toPath(),
        StandardCopyOption.REPLACE_EXISTING); }
    Files.write(new File(slot,".complete").toPath(),new byte[0]); // complete LAST
    if(!p.edit().putString("provisional",id).putInt("pendingBuild",m.getInt("buildNumber"))
      .putLong("healthTimeoutMs",m.getJSONObject("health").getLong("timeoutMs"))
      .putString("etag",c.getHeaderField("ETag")).putLong("lastCheck",now).putInt("failures",0).commit())throw new IOException("staging journal not durable");
    return "staged"; }finally{c.disconnect();} }
  void store(HttpURLConnection c,long now){ p.edit().putString("etag",c.getHeaderField("ETag"))
      .putLong("lastCheck",now).putInt("failures",0).apply(); }

  static boolean validObject(File f,JSONObject spec){
    try{ return f.isFile()&&f.length()==spec.getLong("sizeBytes")&&SurObjectIO.digest(f).equals(spec.getString("sha256")); }catch(Exception e){return false;}
  }
  static boolean verify(JSONObject m){
    if(!CHANNEL.enabled)return false;
    try{ JSONObject s=m.getJSONObject("signature");
      if(!"ecdsa-p256-sha256".equals(s.getString("algorithm"))||!KEY_ID.equals(s.getString("keyId"))) return false;
      byte[] sig=Base64.decode(s.getString("value"),Base64.DEFAULT); if(!isDer(sig)) return false;
      JSONObject copy=new JSONObject(m.toString()); copy.remove("signature");
      PublicKey k=KeyFactory.getInstance("EC").generatePublic(new X509EncodedKeySpec(
        Base64.decode(PUBLIC_KEY_B64,Base64.DEFAULT)));
      Signature v=Signature.getInstance("SHA256withECDSA"); v.initVerify(k);
      v.update(canonical(copy).getBytes(StandardCharsets.UTF_8)); return v.verify(sig);
    }catch(Exception e){ return false; } }
  static boolean isDer(byte[] b){ if(b.length<8||b.length>72||b[0]!=0x30||b[1]!=b.length-2) return false;
    int p=2; for(int n=0;n<2;n++){ if(p+2>b.length||b[p]!=2) return false; int l=b[p+1];
      if(l<=0||l>33||p+2+l>b.length||(b[p+2]&0x80)!=0) return false; if(l>1&&b[p+2]==0&&(b[p+3]&0x80)==0)return false; p+=2+l; } return p==b.length; }
  static final Set<String> SIGNED_PATHS=Collections.unmodifiableSet(new HashSet<>(Arrays.asList("app.js data/countries.json data/outlets.json data/political-groups.json data/sections.json icon.svg index.html manifest.webmanifest news-engine.js styles.css updates/updates.css updates/updates.js".split(" "))));
  static final Set<String> TOP=new HashSet<>(Arrays.asList("schemaVersion appId channel releaseId version buildNumber createdAt expiresAt minNativeVersion minSurVersion bridge entrypoint blobBaseUrl files totalSizeBytes rollout health signature".split(" ")));
  static boolean valid(JSONObject m){
    if(!CHANNEL.enabled)return false;
    try{ for(Iterator<String> i=m.keys();i.hasNext();) if(!TOP.contains(i.next())) return false;
      if(m.getInt("schemaVersion")!=2||!"pheme".equals(m.getString("appId"))) return false;
      String release=m.getString("releaseId");
      if(!release.matches("[A-Za-z0-9][A-Za-z0-9._-]{0,127}")||release.contains(".."))return false;
      if(!"index.html".equals(m.getString("entrypoint")))return false;
      if(!new URL(new URL(MANIFEST_URL),"objects/").toString().equals(m.getString("blobBaseUrl"))) return false;
      for(String key:new String[]{"version","minNativeVersion","minSurVersion"})if(!m.getString(key).matches("[0-9]{1,9}\\.[0-9]{1,9}\\.[0-9]{1,9}"))return false;
      long build=integer(m,"buildNumber");if(build<0||build>Integer.MAX_VALUE)return false;
      JSONObject rollout=m.getJSONObject("rollout"),health=m.getJSONObject("health"),br=m.getJSONObject("bridge");
      long pct=integer(rollout,"percent"),timeout=integer(health,"timeoutMs"),min=integer(br,"min"),max=integer(br,"max");
      if(pct<0||pct>100||timeout<1||timeout>120000||health.getJSONArray("requiredChecks").length()<1||min<0||min>max||max>Integer.MAX_VALUE)return false;
      JSONArray f=m.getJSONArray("files"); if(f.length()!=SIGNED_PATHS.size()) return false;
      Set<String> seen=new HashSet<>(); long total=0; boolean entry=false;
      for(int i=0;i<f.length();i++){ JSONObject x=f.getJSONObject(i); String path=x.getString("path");
        if(path.length()>512||path.indexOf(0)>=0||path.startsWith("/")||path.contains("\\")||path.contains("//")) return false;
        for(String s:path.split("/",-1)) if(s.isEmpty()||s.equals(".")||s.equals("..")) return false;
        if(!SIGNED_PATHS.contains(path)||!seen.add(path.toLowerCase(Locale.ROOT))) return false;
        if(!x.getString("sha256").matches("[0-9a-f]{64}")) return false;
        long size=integer(x,"sizeBytes");if(size<0||size>9007199254740991L)return false; total=Math.addExact(total,size);if(total>9007199254740991L)return false;if(path.equals(m.getString("entrypoint"))) entry=true; }
      return entry && total==integer(m,"totalSizeBytes");
    }catch(Exception e){ return false; } }
  static long integer(JSONObject o,String key) throws Exception {
    Object n=o.get(key);if(!(n instanceof Integer||n instanceof Long))throw new IllegalArgumentException("noninteger "+key);return ((Number)n).longValue();
  }
  static int cmpVersion(String a,String b){
    String[] x=a.split("\\."), y=b.split("\\.");
    for(int i=0;i<3;i++){int c=Integer.compare(Integer.parseInt(x[i]),Integer.parseInt(y[i]));if(c!=0)return c;}return 0;
  }
  String gates(JSONObject m,long now) throws Exception {
    if(!"stable".equals(m.getString("channel"))) return "channel";
    // SUR native interface version is independent of APK marketing/version code.
    if(cmpVersion("1.0.0",m.getString("minNativeVersion"))<0||cmpVersion("0.1.0",m.getString("minSurVersion"))<0)return "native-too-old";
    if(m.getInt("buildNumber")<p.getInt("buildNumber",0)) return "downgrade";
    JSONObject br=m.getJSONObject("bridge"); if(1<br.getInt("min")||1>br.getInt("max")) return "bridge";
    if(!m.isNull("expiresAt")){ SimpleDateFormat f=new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'",Locale.US);
      f.setTimeZone(TimeZone.getTimeZone("UTC")); f.setLenient(false);
      if(f.parse(m.getString("expiresAt")).getTime()<=now) return "expired"; }
    byte[] h=MessageDigest.getInstance("SHA-256").digest(
      (p.getString("installId","")+":"+m.getString("releaseId")).getBytes(StandardCharsets.UTF_8));
    long bucket=((h[0]&0xffL)<<24)|((h[1]&0xffL)<<16)|((h[2]&0xffL)<<8)|(h[3]&0xffL);
    if(bucket%100>=m.getJSONObject("rollout").getInt("percent")) return "rollout";
    return null; }
  static String sha256(byte[] d) throws Exception { StringBuilder s=new StringBuilder();
    for(byte b:MessageDigest.getInstance("SHA-256").digest(d)) s.append(String.format("%02x",b)); return s.toString(); }
  static byte[] readAll(InputStream in,int max) throws Exception { ByteArrayOutputStream o=new ByteArrayOutputStream();
    byte[] b=new byte[8192]; int n; while((n=in.read(b))>0){ o.write(b,0,n); if(o.size()>max) throw new IOException("too large"); } return o.toByteArray(); }
  // Canonical JSON: sorted keys (UTF-16), safe ints only — must match shared/sur.mjs
  static String canonical(Object v) throws Exception {
    if(v==null||v==JSONObject.NULL) return "null";
    if(v instanceof Boolean) return v.toString();
    if(v instanceof Integer||v instanceof Long) return v.toString();
    if(v instanceof Number) throw new IllegalArgumentException("non-integer in signed manifest");
    if(v instanceof String){ String s=(String)v; StringBuilder o=new StringBuilder("\"");
      for(int i=0;i<s.length();i++){ char c=s.charAt(i);
        if(c=='"')o.append("\\\""); else if(c=='\\')o.append("\\\\");
        else if(c=='\b')o.append("\\b"); else if(c=='\f')o.append("\\f");
        else if(c=='\n')o.append("\\n"); else if(c=='\r')o.append("\\r");
        else if(c=='\t')o.append("\\t"); else if(c<0x20)o.append(String.format("\\u%04x",(int)c));
        else o.append(c); } return o.append('"').toString(); }
    if(v instanceof JSONArray){ JSONArray a=(JSONArray)v; List<String> x=new ArrayList<>();
      for(int i=0;i<a.length();i++) x.add(canonical(a.get(i))); return "["+String.join(",",x)+"]"; }
    JSONObject o=(JSONObject)v; List<String> ks=new ArrayList<>();
    for(Iterator<String> i=o.keys();i.hasNext();) ks.add(i.next()); Collections.sort(ks);
    List<String> x=new ArrayList<>(); for(String k:ks) x.add(canonical(k)+":"+canonical(o.get(k)));
    return "{"+String.join(",",x)+"}"; }
}
