package studio.takechain.queue;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.zip.InflaterInputStream;

/** Read only PNG ancillary text and ISO BMFF metadata. Skip pixels and
 * movie data. A truncated file, excessive nesting or a short skip ends the
 * scan without making the original download fail. */
final class MediaNotes {
    private static final int MAX=128*1024;
    private final DataInputStream in;
    private int headers=1024,budget=512*1024;
    private final List<String> notes=new ArrayList<>();
    private MediaNotes(InputStream stream){in=new DataInputStream(stream);}
    static List<String> read(InputStream stream,long size,String mime){
        MediaNotes r=new MediaNotes(stream);
        try{
            if(size>=8&&size<=96L*1024*1024){
                if("image/png".equals(mime)&&r.in.readLong()==0x89504e470d0a1a0aL)r.png(size-8);
                if("video/mp4".equals(mime)||"video/quicktime".equals(mime))r.boxes(size,"",0);
            }
        }catch(IOException ignored){}
        return r.notes;
    }
    private void skip(long length)throws IOException{
        if(length<0||length>0&&in.skip(length)!=length)throw new EOFException();
    }
    private byte[] read(long n)throws IOException{
        if(n<0||n>MAX||n>budget)throw new EOFException();
        byte[] bytes=new byte[(int)n];in.readFully(bytes);budget-=bytes.length;return bytes;
    }
    private String type()throws IOException{return new String(read(4),StandardCharsets.ISO_8859_1);}
    // Reject non-standard JSON comments and single-quoted tokens that a
    // permissive platform parser could otherwise interpret differently.
    static boolean bounded(String json){
        int depth=0;
        boolean quoted=false;
        for(int i=0;i<json.length();i++){
            char c=json.charAt(i);
            if(c=='"')quoted=!quoted;
            else if(quoted){if(c=='\\')i++;}
            else if(c=='{'||c=='['){if(++depth>24)return false;}
            else if(c=='}'||c==']'){if(--depth<0)return false;}
            else if(c=='/'||c=='\''||c=='#')return false;
        }
        return !quoted&&depth==0;
    }
    private void add(byte[] data,int offset){
        if(offset<data.length&&notes.size()<24){
            String value=new String(data,offset,data.length-offset,StandardCharsets.UTF_8).trim();
            if(value.startsWith("{")&&value.endsWith("}")&&bounded(value))notes.add(value);
        }
    }
    private static int zero(byte[] b,int p)throws IOException{
        while(p<b.length&&b[p]!=0)p++;
        if(p>=b.length)throw new EOFException();
        return p+1;
    }
    private void png(long remaining)throws IOException{
        while(remaining>=12&&--headers>0&&notes.size()<24){
            int n=in.readInt();String name=type();
            if(name.equals("IEND")||n<0||n>remaining-12)return;
            remaining-=12+n;
            if(n<=MAX&&name.matches("tEXt|iTXt|zTXt")){
                byte[] b=read(n);
                try{
                    int p=zero(b,0);
                    if(p<=80&&new String(b,0,p-1,StandardCharsets.ISO_8859_1)
                        .matches("(?i)sogni[ ._a-z0-9-]*|parameters|settings|metadata|comment|description")){
                        boolean packed=name.equals("zTXt");
                        if(packed)p++;
                        if(name.equals("iTXt")){
                            if(p+2>b.length)throw new EOFException();
                            packed=b[p]==1;
                            p=zero(b,zero(b,p+2));
                        }
                        if(!packed)add(b,p);
                        else if(p<n)inflate(b,p);
                    }
                }catch(IOException ignored){}
            }else skip(n);
            skip(4);
        }
    }
    private void inflate(byte[] b,int p)throws IOException{
        try(InflaterInputStream zip=new InflaterInputStream(new ByteArrayInputStream(b,p,b.length-p))){
            ByteArrayOutputStream out=new ByteArrayOutputStream();
            byte[] block=new byte[2048];int n;
            while((n=zip.read(block))!=-1){
                if((budget-=n)<0||out.size()+n>MAX)return;
                out.write(block,0,n);
            }
            add(out.toByteArray(),0);
        }
    }
    private void boxes(long remaining,String parent,int depth)throws IOException{
        if(depth>8)throw new EOFException();
        while(remaining>=8&&--headers>0&&notes.size()<24){
            long size=in.readInt()&0xffffffffL;
            String name=type();int header=8;
            if(size==0)size=remaining;
            else if(size==1){
                if(remaining<16)throw new EOFException();
                size=in.readLong();header=16;
            }
            if(size<header||size>remaining)throw new EOFException();
            remaining-=size;
            long n=size-header;
            if(parent.equals("ilst")||name.matches("moov|udta|meta|ilst|trak")){
                if(name.equals("meta")){if(n<4)throw new EOFException();skip(4);n-=4;}
                boxes(n,parent.equals("ilst")?"tag":name,depth+1);
            }else if(name.equals("data")&&parent.equals("tag")&&n>8&&n<=MAX){
                skip(8);add(read(n-8),0);
            }else if(parent.equals("udta")&&name.matches("©cmt|©des|desc|sogn")&&n<=MAX){
                byte[] data=read(n);
                add(data,data.length>=4&&((data[0]&255)*256+(data[1]&255)==n-4)?4:0);
            }else skip(n);
        }
        if(headers<=0||notes.size()>=24)throw new EOFException();
        skip(remaining);
    }
}
