package com.somniel.pheme.preview;

import java.io.*;
import java.nio.file.*;
import java.security.MessageDigest;

/** Private object store: stream only signed declared bytes, never heap-buffer a payload. */
public final class SurObjectIO {
  static boolean hasSpace(long available,long required,long reserve){
    return available>=reserve&&required>=0&&required<=available-reserve;
  }
  static String digest(File file)throws Exception{
    MessageDigest md=MessageDigest.getInstance("SHA-256");
    try(InputStream in=new FileInputStream(file)){
      byte[] b=new byte[65536];int n;while((n=in.read(b))!=-1)if(n>0)md.update(b,0,n);
    }
    StringBuilder s=new StringBuilder();for(byte b:md.digest())s.append(String.format("%02x",b));return s.toString();
  }
  static boolean validRange(String raw,long offset,long size){
    return offset>0&&offset<size&&("bytes "+offset+"-"+(size-1)+"/"+size).equals(raw);
  }
  static void appendExact(InputStream input,File partial,long offset,long size)throws IOException{
    if(offset<0||size<offset)throw new IOException("invalid signed length");
    if(offset!=0&&partial.length()!=offset)throw new IOException("partial offset mismatch");
    try(RandomAccessFile file=new RandomAccessFile(partial,"rw")){
      file.setLength(offset);file.seek(offset);byte[] b=new byte[65536];long left=size-offset;
      while(left>0){int n=input.read(b,0,(int)Math.min((long)b.length,left));if(n<0)throw new EOFException("short object");if(n==0)continue;file.write(b,0,n);left-=n;}
      if(input.read()!=-1){ file.setLength(0); throw new IOException("object exceeds signed length"); }
      file.getFD().sync();
    }
  }
  static void promote(File partial,File object)throws IOException{
    // Both are in the same app-private object directory. Never expose a partial
    // under its final hash name, even if process dies during transfer.
    Files.move(partial.toPath(),object.toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);
  }
}
