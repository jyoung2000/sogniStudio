package studio.takechain.queue;

import java.io.*;
import java.util.regex.*;

/** Single HTTP byte range for WebView video seeks. */
final class VideoRange {
    final long start, end;
    final boolean partial;
    VideoRange(long size,String header)throws IOException{
        partial=header!=null;
        if(!partial){start=0;end=size-1;return;}
        Matcher m=Pattern.compile("bytes=([0-9]{0,18})-([0-9]{0,18})").matcher(header);
        if(!m.matches()||m.group(1).isEmpty()&&m.group(2).isEmpty())throw new IOException();
        if(m.group(1).isEmpty()){
            start=Math.max(0,size-Long.parseLong(m.group(2)));
            end=size-1;
        }else{
            start=Long.parseLong(m.group(1));
            end=m.group(2).isEmpty()?size-1:Math.min(size-1,Long.parseLong(m.group(2)));
        }
        if(start>end)throw new IOException();
    }
    long length(){return end-start+1;}
    InputStream open(InputStream in)throws IOException{
        long offset=start;
        while(offset>0){
            long skipped=in.skip(offset);
            if(skipped<=0){if(in.read()==-1)throw new EOFException();skipped=1;}
            offset-=skipped;
        }
        return new FilterInputStream(in){
            long remaining=length();
            public int read()throws IOException{
                if(remaining==0)return -1;
                int n=super.read();
                if(n!=-1)remaining--;
                return n;
            }
            public int read(byte[] b,int off,int len)throws IOException{
                if(remaining==0)return -1;
                int n=super.read(b,off,(int)Math.min(remaining,len));
                if(n>0)remaining-=n;
                return n;
            }
            public long skip(long n)throws IOException{
                long count=super.skip(Math.min(remaining,n));
                remaining-=count;
                return count;
            }
            public int available()throws IOException{return (int)Math.min(remaining,super.available());}
        };
    }
}
