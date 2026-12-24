#![cfg_attr(not(debug_assertions),windows_subsystem="windows")]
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
 .header("Content-Security-Policy","default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'")
 .header("Permissions-Policy","microphone=(), camera=(), geolocation=()").body(body).unwrap()
}
fn main(){
 tauri::Builder::default()
 .register_uri_scheme_protocol("sur",|_ctx,r|{
  if r.method()!=tauri::http::Method::GET||!origin(r.uri()){return response(403,"text/plain",vec![])}
  let Some(p)=path(r.uri().path()) else{return response(403,"text/plain",vec![])};
  match asset(&p){Some(b)=>response(200,mime(&p),b.to_vec()),None=>response(404,"text/plain",vec![])}
 })
 .setup(|app|{
  tauri::WebviewWindowBuilder::new(app,"main",tauri::WebviewUrl::App("index.html".into()))
   .title("Pheme — offline factory candidate").inner_size(1200.,800.)
   .on_navigation(|url|{
      let good=matches!(url.host_str(),Some("tauri.localhost")|Some("sur.localhost"));
      good&&url.scheme()=="http"&&url.port().is_none()&&url.username().is_empty()&&url.password().is_none()
   }).build()?;
  Ok(())
 })
 .run(tauri::generate_context!()).expect("Pheme offline factory");
}
#[cfg(test)]
mod factory_tests{
 use super::*;
 #[test]fn path_policy(){assert_eq!(path("/").as_deref(),Some("index.html"));assert_eq!(path("/a%20b.css").as_deref(),Some("a b.css"));for bad in ["/../x","/%2e%2e/x","/a%5cb","/C:%5cx","//x","/%00x","/a%252ex","/a//b"]{assert!(path(bad).is_none(),"{bad}");}}
 #[test]fn origin_policy(){assert!(origin(&"http://sur.localhost/index.html".parse().unwrap()));for bad in ["http://tauri.localhost/","http://sur.localhost.evil.invalid/","sur://evil.invalid/","sur://localhost:88/","http://a@sur.localhost/","https://sur.localhost/"]{assert!(!origin(&bad.parse().unwrap()),"{bad}")}}
 #[test]fn embedded_policy(){for good in ["index.html","app.js","news-engine.js","styles.css","data/countries.json","data/outlets.json","data/political-groups.json","data/sections.json","updates/updates.js","updates/updates.css","icon.svg","manifest.webmanifest"]{assert!(asset(good).is_some())}for bad in ["../README.md","sw.js","C:/Windows/system.ini","state.json","sur/slots/current/index.html","news/stories.json"]{assert!(asset(bad).is_none(),"{bad}")}}
}
