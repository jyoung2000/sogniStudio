package studio.takechain.queue;

import java.io.*;
import java.util.Arrays;

public final class VideoRangeTest {
    public static void main(String[] args)throws Exception{
        byte[] data={1,2,3,4,5,6,7,8};
        for(String spec:new String[]{null,"bytes=0-","bytes=1-3","bytes=4-40","bytes=-4"}){
            VideoRange range=new VideoRange(data.length,spec);
            int start=spec==null||spec.equals("bytes=0-")?0:spec.equals("bytes=1-3")?1:4;
            int end=start==1?4:8;
            InputStream in=range.open(new ByteArrayInputStream(data));
            if(range.partial!=(spec!=null)||range.length()!=end-start||in.available()!=end-start||
               !Arrays.equals(in.readAllBytes(),Arrays.copyOfRange(data,start,end))||in.read()!=-1)
                throw new AssertionError(spec);
        }
        for(String invalid:new String[]{"items=1-","bytes=4-1","bytes=8-","bytes=-","bytes=0-1,4-6"}){
            try{new VideoRange(8,invalid);throw new AssertionError(invalid);}catch(IOException expected){}
        }
        VideoRange large=new VideoRange(512L*1024*1024,"bytes=301989888-");
        if(large.length()!=224L*1024*1024)throw new AssertionError();
        System.out.println("PASS · Android video ranges, large files and invalid seeks");
    }
}
