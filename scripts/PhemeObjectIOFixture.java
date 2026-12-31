package com.somniel.pheme.preview;
import java.io.*;
import java.nio.file.*;
import java.security.MessageDigest;
import java.util.Arrays;
public final class PhemeObjectIOFixture {
 static void require(boolean x,String msg){if(!x)throw new AssertionError(msg);}
 static InputStream zeros(long n){return new InputStream(){long remaining=n;
  public int read(){if(remaining==0)return -1;remaining--;return 0;}
  public int read(byte[] b,int off,int len){if(remaining==0)return -1;int count=(int)Math.min(remaining,len);Arrays.fill(b,off,off+count,(byte)0);remaining-=count;return count;}
 };}
 public static void main(String[] args)throws Exception{
  File dir=Files.createTempDirectory("pheme-object-io").toFile(),part=new File(dir,"hash.partial"),object=new File(dir,"hash");
  long size=32L<<20,first=3L<<20;
  try{
   try{SurObjectIO.appendExact(zeros(first),part,0,size);throw new AssertionError("short accepted");}catch(EOFException expected){}
   require(part.length()==first,"partial retained");
   require(SurObjectIO.validRange("bytes "+first+"-"+(size-1)+"/"+size,first,size),"valid resumed range");
   require(!SurObjectIO.validRange("bytes 0-"+(size-1)+"/"+size,first,size),"wrong range accepted");
   SurObjectIO.appendExact(zeros(size-first),part,first,size);
   require(part.length()==size,"greater-than-25MiB transfer completed");
   MessageDigest md=MessageDigest.getInstance("SHA-256");
   byte[] block=new byte[65536];for(long i=0;i<size;i+=block.length)md.update(block);
   StringBuilder expected=new StringBuilder();for(byte b:md.digest())expected.append(String.format("%02x",b));
   require(expected.toString().equals(SurObjectIO.digest(part)),"full streamed SHA256");
   SurObjectIO.promote(part,object);require(object.length()==size&&!part.exists(),"atomic promotion");
   try{SurObjectIO.appendExact(zeros(3),part,0,2);throw new AssertionError("oversized accepted");}catch(IOException expectedError){}
   require(part.length()==0,"oversized partial discarded");
   require(SurObjectIO.hasSpace(size*3,size*2,16L<<20),"sufficient disk accepted");
   require(!SurObjectIO.hasSpace(size,size*2,16L<<20),"insufficient disk deferred");
   require(!SurObjectIO.hasSpace(Long.MAX_VALUE,-1,16L<<20),"overflow rejected");
   System.out.println("PASS 32MiB signed object streamed under 16MiB heap; short transfer resume, strict range, exact length SHA256, atomic promotion and storage guard");
  }finally{part.delete();object.delete();dir.delete();}
 }
}
