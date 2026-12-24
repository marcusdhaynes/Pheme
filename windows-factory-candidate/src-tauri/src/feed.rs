// Data-only transport. No runtime URL, proxy, cookies, authorization, remote code or updater.
use chrono::{DateTime,Utc};
use reqwest::{blocking::Client,header::{ACCEPT,ACCEPT_ENCODING,CONTENT_TYPE,CONTENT_LENGTH,ETAG,IF_NONE_MATCH,CACHE_CONTROL},redirect::Policy};
use serde::{Serialize,Deserialize};
use serde_json::Value;
use std::{collections::HashSet,fs,io::{Read,Write},path::Path,time::Duration};
const URL:&str="https://marcusdhaynes.github.io/Pheme/news/stories.json";
const LIMIT:usize=12*1024*1024;
const CACHE_LIMIT:u64=24*1024*1024;
#[derive(Clone,Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
struct Cache {body:String,etag:Option<String>}
#[derive(Clone)]
pub struct Edition {pub body:String,pub updated:String,pub links:HashSet<String>,pub state:&'static str}
fn validate_url(s:&str)->Option<String>{
 let u=reqwest::Url::parse(s).ok()?;
 if s.len()>4096||u.scheme()!="https"||u.host_str().is_none()||!u.username().is_empty()||u.password().is_some()||u.port().is_some(){return None}
 Some(u.to_string())
}
fn bounded(v:&Value,depth:usize)->bool{
 if depth>16{return false}
 match v {Value::String(s)=>s.len()<=8192,Value::Array(a)=>a.len()<=2000&&a.iter().all(|x|bounded(x,depth+1)),Value::Object(o)=>o.len()<=64&&o.iter().all(|(k,x)|k.len()<=128&&bounded(x,depth+1)),_=>true}
}
fn links(v:&Value,out:&mut HashSet<String>){
 match v{
 Value::Object(o)=>{
  if let Some(s)=o.get("url").and_then(Value::as_str).and_then(validate_url){out.insert(s);}
  if let Some(a)=o.get("sources").and_then(Value::as_array){for x in a{if let Some(s)=x.as_str().and_then(validate_url){out.insert(s);}}}
  for x in o.values(){links(x,out)}
 },
 Value::Array(a)=>for x in a{links(x,out)},
 _=>{}
 }
}
fn parse(c:&Cache,state:&'static str)->Option<Edition>{
 if c.body.len()>LIMIT||c.body.is_empty()||c.etag.as_ref().is_some_and(|s|!valid_etag(s)){return None}
 let v:Value=serde_json::from_str(&c.body).ok()?;
 let obj=v.as_object()?;
 if obj.len()!=3||!obj.contains_key("diagnostics")||!obj.contains_key("events")||!obj.contains_key("updatedAt")||!obj.get("diagnostics")?.is_object()||!bounded(&v,0){return None}
 let updated=obj.get("updatedAt")?.as_str()?;
 let date=DateTime::parse_from_rfc3339(updated).ok()?;
 if date.with_timezone(&Utc)>Utc::now()+chrono::Duration::minutes(10){return None}
 let events=obj.get("events")?.as_array()?;
 if events.len()>1400{return None}
 let mut ids=HashSet::new();
 let mut allowed=HashSet::new();
 for e in events{
  let o=e.as_object()?;
  let id=o.get("eventId")?.as_str()?;
  if id.is_empty()||id.len()>128||!ids.insert(id)||o.get("title")?.as_str()?.is_empty()||o.get("reviewStatus")?.as_str()?.is_empty(){return None}
  let countries=o.get("countries")?.as_array()?;
  if countries.is_empty()||countries.len()>195||!countries.iter().all(|x|x.as_str().is_some_and(|s|!s.is_empty())){return None}
  DateTime::parse_from_rfc3339(o.get("updatedAt")?.as_str()?).ok()?;
  let pubs=o.get("publications")?.as_array()?;
  if pubs.is_empty()||pubs.len()>64{return None}
  for p in pubs{
   let p=p.as_object()?;
   if p.get("title")?.as_str()?.is_empty()||p.get("url")?.as_str()?.is_empty(){return None}
   let u=reqwest::Url::parse(p.get("url")?.as_str()?).ok()?;
   if !matches!(u.scheme(),"http"|"https")||u.host_str().is_none()||!u.username().is_empty()||u.password().is_some(){return None}
  }
  links(e,&mut allowed);
 }
 Some(Edition{body:c.body.clone(),updated:updated.to_string(),links:allowed,state})
}
fn valid_etag(s:&str)->bool{
 s.len()<=128&&s.is_ascii()&&s.trim()==s&&s.bytes().all(|x|x>=0x21&&x<=0x7e)&&
 (s.starts_with('"')||s.starts_with("W/\""))&&s.ends_with('"')
}
fn load(path:&Path)->Option<Cache>{
 let f=fs::File::open(path).ok()?;
 if f.metadata().ok()?.len()>CACHE_LIMIT{return None}
 let mut b=Vec::new();f.take(CACHE_LIMIT+1).read_to_end(&mut b).ok()?;
 if b.len() as u64>CACHE_LIMIT{return None}
 let c:Cache=serde_json::from_slice(&b).ok()?;parse(&c,"cached")?;Some(c)
}
fn save(path:&Path,c:&Cache)->Option<()>{
 let dir=path.parent()?;fs::create_dir_all(dir).ok()?;
 let mut t=tempfile::NamedTempFile::new_in(dir).ok()?;
 serde_json::to_writer(t.as_file_mut(),c).ok()?;t.flush().ok()?;t.as_file().sync_all().ok()?;
 if t.as_file().metadata().ok()?.len()>CACHE_LIMIT{return None}
 t.persist(path).ok()?;Some(())
}
enum ResultData {Fresh(Cache),Unchanged}
fn decide(status:u16,content_type:Option<&str>,len:Option<u64>,etag:Option<&str>,body:&mut dyn Read,old:Option<&Cache>)->Option<ResultData>{
 if status==304{return old.filter(|c|c.etag.is_some()).map(|_|ResultData::Unchanged)}
 if status!=200||content_type?.split(';').next()?.trim().to_ascii_lowercase()!="application/json"||len.is_some_and(|n|n>LIMIT as u64){return None}
 let mut b=Vec::new();body.take((LIMIT+1) as u64).read_to_end(&mut b).ok()?;
 if b.len()>LIMIT||len.is_some_and(|n|n!=b.len() as u64){return None}
 let c=Cache{body:String::from_utf8(b).ok()?,etag:etag.filter(|s|valid_etag(s)).map(str::to_owned)};
 let new=parse(&c,"online")?;
 if let Some(old)=old.and_then(|c|parse(c,"cached")){
  let a=DateTime::parse_from_rfc3339(&new.updated).ok()?;
  let b=DateTime::parse_from_rfc3339(&old.updated).ok()?;
  if a<b||(a==b&&new.body!=old.body){return None}
 }
 Some(ResultData::Fresh(c))
}
fn request(old:Option<&Cache>)->Option<ResultData>{
 let c=Client::builder().redirect(Policy::none()).no_proxy().connect_timeout(Duration::from_secs(10)).timeout(Duration::from_secs(25)).build().ok()?;
 let mut r=c.get(URL).header(ACCEPT,"application/json").header(ACCEPT_ENCODING,"identity").header(CACHE_CONTROL,"no-cache");
 if let Some(etag)=old.and_then(|c|c.etag.as_ref()){r=r.header(IF_NONE_MATCH,etag.as_str())}
 let mut r=r.send().ok()?;
 if r.url().as_str()!=URL{return None}
 let status=r.status().as_u16();
 let ct=r.headers().get(CONTENT_TYPE).and_then(|x|x.to_str().ok()).map(str::to_owned);
 let len=r.headers().get(CONTENT_LENGTH).and_then(|x|x.to_str().ok()).and_then(|x|x.parse().ok());
 let tag=r.headers().get(ETAG).and_then(|x|x.to_str().ok()).map(str::to_owned);
 decide(status,ct.as_deref(),len,tag.as_deref(),&mut r,old)
}
pub fn edition(path:&Path)->Option<Edition>{
 let old=load(path);
 match request(old.as_ref()){
  Some(ResultData::Unchanged)=>old.as_ref().and_then(|c|parse(c,"not-modified")),
  Some(ResultData::Fresh(c))=>{let mut ed=parse(&c,"online")?;if save(path,&c).is_none(){ed.state="online-no-cache";}Some(ed)},
  None=>old.as_ref().and_then(|c|parse(c,"cached"))
 }
}
pub fn allowed_source(ed:&Edition,s:&str)->Option<String>{
 let s=validate_url(s)?;ed.links.contains(&s).then_some(s)
}
#[cfg(test)]
mod tests{
 use super::*;
 fn data(date:&str)->String{format!(r#"{{"updatedAt":"{}","diagnostics":{{}},"events":[{{"eventId":"qa","title":"Synthetic fixture only","reviewStatus":"unverified-headline-aggregation","countries":["Canada"],"updatedAt":"{}","publications":[{{"title":"QA only","url":"https://fixture.invalid/news"}}]}}]}}"#,date,date)}
 fn c(date:&str)->Cache{Cache{body:data(date),etag:Some("\"a\"".into())}}
 #[test] fn exact_200_304_and_rollback(){let a=c("2020-01-02T00:00:00Z");let b=c("2020-01-01T00:00:00Z");assert!(matches!(decide(304,None,None,None,&mut &[][..],Some(&a)),Some(ResultData::Unchanged)));assert!(decide(304,None,None,None,&mut &[][..],None).is_none());assert!(decide(200,Some("application/json"),None,None,&mut b.body.as_bytes(),Some(&a)).is_none());assert!(matches!(decide(200,Some("application/json; charset=utf-8"),Some(a.body.len() as u64),Some("\"a\""),&mut a.body.as_bytes(),None),Some(ResultData::Fresh(_))));}
 #[test] fn fail_closed_invalid_and_bounds(){let a=c("2020-01-02T00:00:00Z");for status in [301,302,403,404,500]{assert!(decide(status,Some("application/json"),None,None,&mut a.body.as_bytes(),None).is_none());}assert!(decide(200,Some("text/html"),None,None,&mut a.body.as_bytes(),None).is_none());assert!(decide(200,Some("application/json"),Some((LIMIT+1) as u64),None,&mut &[][..],None).is_none());let big=vec![b' ';LIMIT+1];assert!(decide(200,Some("application/json"),None,None,&mut big.as_slice(),None).is_none());for bad in ["{}","[]","{\"events\":[]}","{\"a\":\"<script>\"}"]{assert!(parse(&Cache{body:bad.into(),etag:None},"online").is_none());}}
 #[test] fn exact_cache_and_link_allowlist(){let d=tempfile::tempdir().unwrap();let p=d.path().join("edition.json");let a=c("2020-01-02T00:00:00Z");save(&p,&a).unwrap();save(&p,&a).unwrap();let b=load(&p).unwrap();assert_eq!(a.body,b.body);let ed=parse(&b,"cached").unwrap();assert!(allowed_source(&ed,"https://fixture.invalid/news").is_some());for s in ["javascript:alert(1)","https://a@fixture.invalid/news","http://fixture.invalid/news","https://fixture.invalid/other","https://fixture.invalid:123/news"]{assert!(allowed_source(&ed,s).is_none())}fs::write(&p,b"poison").unwrap();assert!(load(&p).is_none());}
}
