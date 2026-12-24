use std::{fs,path::PathBuf};
fn main(){
 let root=PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..").canonicalize().unwrap();
 let out=PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
 let mut code=String::from("fn asset(p:&str)->Option<&'static [u8]>{match p{");
 let dir=out.join("pheme-embedded");fs::create_dir_all(&dir).unwrap();
 // Exact existing 12-file interface scope. Never bundle article feeds, signing data or a service worker.
 for name in ["index.html","app.js","news-engine.js","styles.css","data/countries.json","data/outlets.json","data/political-groups.json","data/sections.json","updates/updates.js","updates/updates.css","icon.svg","manifest.webmanifest"]{
  let src=root.join(name);assert!(src.is_file()&&!fs::symlink_metadata(&src).unwrap().file_type().is_symlink(),"missing/nonregular asset {name}");
  let dest=dir.join(name);fs::create_dir_all(dest.parent().unwrap()).unwrap();fs::copy(&src,&dest).unwrap();
  println!("cargo:rerun-if-changed={}",src.display());
  code+=&format!("{name:?}=>Some(include_bytes!({:?})),",dest.to_str().unwrap());
 }
 code+="_=>None,}}";fs::write(out.join("embedded.rs"),code).unwrap();tauri_build::build();
}
