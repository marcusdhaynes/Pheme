#![cfg_attr(not(debug_assertions),windows_subsystem="windows")]
mod feed;
use std::sync::{Arc,Mutex};
use tauri::Manager;
use sha2::{Sha256,Digest};
include!(concat!(env!("OUT_DIR"),"/embedded.rs"));
fn origin(uri:&tauri::http::Uri)->bool{
 let s=uri.scheme_str().unwrap_or("");let h=uri.authority().map(|a|a.as_str()).unwrap_or("");
 (s=="sur"&&h=="localhost")||(cfg!(windows)&&s=="http"&&h=="sur.localhost")
}
fn path(raw:&str)->Option<String>{
 let p=raw.strip_prefix('/')?;if p.is_empty(){return Some("index.html".into())}
 let mut out=Vec::new();let b=p.as_bytes();let mut i=0;
 while i<b.len(){if b[i]==b'%'{
  if i+2>=b.len(){return None}
  let h=(b[i+1] as char).to_digit(16)?;let l=(b[i+2] as char).to_digit(16)?;
  out.push(((h<<4)|l) as u8);i+=3;
 }else{out.push(b[i]);i+=1}}
 let p=String::from_utf8(out).ok()?;
 if p.contains(['\\',':','\0','%'])||p.len()>512||p.split('/').any(|s|s.is_empty()||s=="."||s==".."){return None}
 Some(p)
}
fn mime(p:&str)->&'static str{match p.rsplit('.').next().unwrap_or(""){
 "html"=>"text/html; charset=utf-8","css"=>"text/css; charset=utf-8","mjs"|"js"=>"text/javascript; charset=utf-8","json"|"webmanifest"=>"application/json","svg"=>"image/svg+xml","png"=>"image/png","jpg"|"jpeg"=>"image/jpeg","webp"=>"image/webp","gif"=>"image/gif","woff2"=>"font/woff2","woff"=>"font/woff","wasm"=>"application/wasm","mp3"=>"audio/mpeg","ogg"=>"audio/ogg","wav"=>"audio/wav",_=>"application/octet-stream"
}}
fn response(status:u16,kind:&str,body:Vec<u8>)->tauri::http::Response<Vec<u8>>{
 tauri::http::Response::builder().status(status).header("Content-Type",kind)
 .header("X-Content-Type-Options","nosniff")
 .header("Content-Security-Policy","default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; frame-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'")
 .header("Cache-Control","no-store").header("Referrer-Policy","no-referrer").header("X-DNS-Prefetch-Control","off")
 .header("Permissions-Policy","microphone=(), camera=(), geolocation=()").body(body).unwrap()
}
fn index_bytes(b:&[u8])->Vec<u8>{
 // The factory keeps exact embedded interface blobs. Removing only external font
 // preconnect/stylesheet tags in the served copy avoids nonessential egress.
 String::from_utf8_lossy(b).lines().filter(|l|!l.contains("<link rel=\"preconnect\" href=\"https://fonts.")&&!l.contains("<link href=\"https://fonts.googleapis.com/")).collect::<Vec<_>>().join("\n").into_bytes()
}
type Session=Arc<Mutex<Option<Option<feed::Edition>>>>;
fn feed_response(ed:Option<&feed::Edition>)->tauri::http::Response<Vec<u8>>{
 let mut r=match ed{Some(e)=>response(200,"application/json; charset=utf-8",e.body.as_bytes().to_vec()),None=>response(503,"text/plain",vec![])};
 let h=r.headers_mut();
 h.insert("X-Pheme-Feed-State",tauri::http::HeaderValue::from_static(ed.map_or("unavailable",|e|e.state)));
 if let Some(e)=ed{if let Ok(v)=tauri::http::HeaderValue::from_str(&e.updated){h.insert("X-Pheme-Feed-Updated",v);}let hex=format!("{:x}",Sha256::digest(e.body.as_bytes()));if let Ok(v)=tauri::http::HeaderValue::from_str(&hex){h.insert("X-Pheme-Feed-Sha256",v);}}
 r
}
fn external_click(url:&tauri::Url,session:&Session)->Option<String>{
 if url.scheme()!="http"||url.host_str()!=Some("sur.localhost")||url.port().is_some()||!url.username().is_empty()||url.password().is_some()||url.path()!="/open-source"||url.fragment().is_some(){return None}
 let q=url.query_pairs().collect::<Vec<_>>();
 if q.len()!=1||q[0].0!="url"{return None}
 let state=session.lock().ok()?;
 feed::allowed_source(state.as_ref()?.as_ref()?,&q[0].1)
}
fn main(){
 let state:Session=Arc::new(Mutex::new(None));
 let fetch_state=state.clone();
 tauri::Builder::default()
 .register_asynchronous_uri_scheme_protocol("sur",move|ctx,r,responder|{
  if r.method()!=tauri::http::Method::GET||!origin(r.uri()){responder.respond(response(403,"text/plain",vec![]));return}
  let Some(p)=path(r.uri().path()) else{responder.respond(response(403,"text/plain",vec![]));return};
  if p=="news/stories.json"{
   if r.uri().query().is_some(){responder.respond(response(403,"text/plain",vec![]));return}
   let cache=ctx.app_handle().path().app_local_data_dir().ok().map(|p|p.join("public-edition-v1.json"));
   let state=fetch_state.clone();
   std::thread::spawn(move||{
    let Ok(mut s)=state.lock() else{responder.respond(feed_response(None));return};
    if s.is_none(){*s=Some(cache.as_deref().and_then(feed::edition));}
    responder.respond(feed_response(s.as_ref().and_then(|x|x.as_ref())));
   });return
  }
  responder.respond(match asset(&p){Some(b)=>response(200,mime(&p),if p=="index.html"{index_bytes(b)}else{b.to_vec()}),None=>response(404,"text/plain",vec![])});
 })
 .setup(move|app|{
  let links=state.clone();
  tauri::WebviewWindowBuilder::new(app,"main",tauri::WebviewUrl::App("index.html".into()))
   .title("Pheme — public news reader").inner_size(1200.,800.)
   .initialization_script(include_str!("factory-notice.js"))
   .on_navigation(|url|{
      let good=matches!(url.host_str(),Some("tauri.localhost")|Some("sur.localhost"));
      good&&url.scheme()=="http"&&url.port().is_none()&&url.username().is_empty()&&url.password().is_none()&&matches!(url.path(),"/"|"/index.html")&&url.query().is_none()
   })
   .on_new_window(move|url,_|{
     // Only the immutable local trusted-click handler constructs this marker.
     // No publisher content is ever displayed in an embedded WebView.
     if let Some(s)=external_click(&url,&links){let _=open::that_detached(s);}
     tauri::webview::NewWindowResponse::Deny
   }).build()?;
  Ok(())
 })
 .run(tauri::generate_context!()).expect("Pheme data-only factory");
}
#[cfg(test)]
mod factory_tests{
 use super::*;
 #[test]fn path_policy(){assert_eq!(path("/").as_deref(),Some("index.html"));assert_eq!(path("/a%20b.css").as_deref(),Some("a b.css"));for bad in ["/../x","/%2e%2e/x","/a%5cb","/C:%5cx","//x","/%00x","/a%252ex","/a//b"]{assert!(path(bad).is_none(),"{bad}");}}
 #[test]fn origin_policy(){assert!(origin(&"http://sur.localhost/index.html".parse().unwrap()));for bad in ["http://tauri.localhost/","http://sur.localhost.evil.invalid/","sur://evil.invalid/","sur://localhost:88/","http://a@sur.localhost/","https://sur.localhost/"]{assert!(!origin(&bad.parse().unwrap()),"{bad}")}}
 #[test]fn embedded_policy(){for good in ["index.html","app.js","news-engine.js","styles.css","data/countries.json","data/outlets.json","data/political-groups.json","data/sections.json","updates/updates.js","updates/updates.css","icon.svg","manifest.webmanifest"]{assert!(asset(good).is_some())}for bad in ["../README.md","sw.js","C:/Windows/system.ini","state.json","sur/slots/current/index.html","news/stories.json"]{assert!(asset(bad).is_none(),"{bad}")}}
}
