package studio.takechain.queue;

import java.util.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.zip.DeflaterOutputStream;

/** Offline Android discovery tests. No SDK credentials, Android runtime or network required. */
public final class ReferenceInputsTest {
    private static Map<String,Object> obj(Object... pairs){
        Map<String,Object> row=new LinkedHashMap<>();
        for(int i=0;i<pairs.length;i+=2)row.put((String)pairs[i],pairs[i+1]);
        return row;
    }
    private static void check(boolean ok){if(!ok)throw new AssertionError();}
    private static final class Collect implements ReferenceInputs.Consumer {
        final Map<String,ReferenceInputs.Input> inputs=new LinkedHashMap<>();
        final Set<String> absent=new HashSet<>();
        final ReferenceInputs reader=new ReferenceInputs("project",this);
        public boolean accept(ReferenceInputs.Input in){
            if(inputs.put(in.slot,in)!=null)throw new AssertionError("Repeated slot "+in.slot);
            return !absent.contains(in.slot);
        }
        void slots(String... names){
            if(!new ArrayList<>(inputs.keySet()).equals(Arrays.asList(names)))throw new AssertionError(inputs.keySet().toString());
        }
        ReferenceInputs.Input get(String slot){return inputs.get(slot);}
    }
    private static byte[] box(String name,byte[] body)throws IOException{
        ByteArrayOutputStream bytes=new ByteArrayOutputStream();
        DataOutputStream out=new DataOutputStream(bytes);
        out.writeInt(body.length+8);out.writeBytes(name);out.write(body);
        return bytes.toByteArray();
    }
    private static void notes()throws IOException{
        check(MediaNotes.bounded("{\"prompt\":\"{{\\\"[[ [} } /#\"}"));
        check(!MediaNotes.bounded("{\"x\":[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[0]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]}"));
        String json="{\"hasContextImage2\":true}";
        ByteArrayOutputStream bytes=new ByteArrayOutputStream();
        DataOutputStream out=new DataOutputStream(bytes);
        out.writeLong(0x89504e470d0a1a0aL);
        out.writeInt(64);out.writeBytes("IDAT");out.write(new byte[68]);
        out.writeInt(json.length()+6);out.writeBytes("tEXtSogni\0"+json);out.writeInt(0);
        ByteArrayOutputStream packed=new ByteArrayOutputStream();
        try(DeflaterOutputStream zip=new DeflaterOutputStream(packed)){zip.write(json.getBytes(StandardCharsets.UTF_8));}
        out.writeInt(packed.size()+7);out.writeBytes("zTXtSogni\0\0");out.write(packed.toByteArray());out.writeInt(0);
        byte[] png=bytes.toByteArray();
        check(MediaNotes.read(new ByteArrayInputStream(png),png.length,"image/png").equals(Arrays.asList(json,json)));
        byte[] movie=box("moov",box("udta",box("ilst",box("sogn",box("data",("12345678"+json).getBytes(StandardCharsets.UTF_8))))));
        check(MediaNotes.read(new ByteArrayInputStream(movie),movie.length,"video/mp4").equals(Arrays.asList(json)));
        check(MediaNotes.read(new ByteArrayInputStream(movie),movie.length-1,"video/mp4").isEmpty());
        byte[] data=box("mdat",json.getBytes(StandardCharsets.UTF_8));
        check(MediaNotes.read(new ByteArrayInputStream(data),data.length,"video/mp4").isEmpty());
        check(MediaNotes.read(new ByteArrayInputStream(data),Long.MAX_VALUE,"video/mp4").isEmpty());
    }
    public static void main(String[] args)throws Exception{
        notes();
        String h3="minimax-h3-ref2va-fp8_r2v";
        Collect c=new Collect();
        Map<String,Object> wire=obj("request",obj("keyFrames",Arrays.asList(obj("hasReferenceImage",true,
            "hasContextImage2",true,"hasReferenceVideo1",true,"hasReferenceAudio1",true,"keyframeFrameIndices",Arrays.asList(25),
            "hasKeyframeImage1",true,"video_frame_count",175,"video_fps","24","duration_ms",7200))));
        check(c.reader.discover(Arrays.asList(wire),h3,"video"));
        c.slots("referenceImage","contextImage2","keyframeImage1","referenceVideo1","referenceAudio1");
        check(c.get("referenceVideo1").endpoint.equals("/v1/media/downloadUrl?jobId=project&type=referenceVideo&id=referenceVideo1"));
        check(c.get("keyframeImage1").endpoint.equals("/v1/image/downloadUrl?jobId=project&type=keyframeImage1"));
        Map<String,Number> timing=new ReferenceInputs("",null).timingFields(Arrays.asList(wire));
        check(timing.get("frames").intValue()==175&&timing.get("fps").intValue()==24&&timing.get("duration").doubleValue()==7.2);

        c=new Collect();
        c.absent.add("contextImage2");
        check(!c.reader.discover(Arrays.asList(obj("input_assets",Arrays.asList(
            obj("slot","contextImage3","url","https://example.org/a"),
            obj("slot","contextImage2","jobId","other"),
            obj("role","contextImage1","job_id","base","image_id","first","content_type","image/png")))),
            "qwen_image_edit_2511_fp8","image"));
        c.slots("contextImage1","contextImage2","contextImage3");
        check(c.get("contextImage1").endpoint.equals("/v1/image/downloadUrl?jobId=base&type=contextImage1&imageId=first&contentType=image%2Fpng"));
        check(c.get("contextImage3").url.equals("https://example.org/a"));

        c=new Collect();
        c.absent.add("contextImage2");
        check(c.reader.discover(Arrays.asList(obj("prompt","Bright garden")),"flux3_image_klein_sd_int8_convrot","image"));
        c.slots("contextImage1","contextImage2");
        check(c.get("contextImage2").optional);
        c=new Collect();
        check(c.reader.discover(Arrays.asList(obj("hasReferenceImage",true,"hasReferenceVideo",true,
            "hasReferenceVideo2",true,"hasReferenceVideo3",true,"hasReferenceMask",true)),
            "minimax-h3-fp8_v2v_controlnet","video"));
        c.slots("referenceImage","referenceMask","referenceVideo","referenceVideo2","referenceVideo3");

        c=new Collect();
        c.reader.discover(Arrays.asList(obj("contextImages",Arrays.asList(
            obj("sourceProjectId","prior","sourceRenderId","face"),
            obj("sourceProjectId","project","sourceRenderId","self"),
            obj("sourceProjectId","../bad","sourceRenderId","bad"),
            obj("url","https://example.org/blocked","media_encrypted",true),
            obj("result",obj("sensitiveContentWithheld",true))))),"gpt-image-2","image");
        c.slots("contextImage1");
        check(c.get("contextImage1").sourceProject.equals("prior")&&c.get("contextImage1").sourceRender.equals("face"));
        check(c.get("contextImage1").endpoint.equals("/v1/image/downloadUrl?jobId=prior&type=complete&imageId=face"));
        c=new Collect();
        c.reader.discover(Arrays.asList(obj("result",obj("mediaEncrypted",true),"referenceImage",true)),h3,"video");
        c.slots();

        c=new Collect();
        String inline="data:image/png;base64,iVBORw0KGgo=";
        c.reader.discover(Arrays.asList(obj("inputImage",obj("data_uri",inline))),"birefnet_image_background_removal_fp16","image");
        c.slots("startingImage");
        check(c.get("startingImage").url.equals(inline));
        c=new Collect();
        c.reader.discover(Arrays.asList(obj("referenceImageURLs",Arrays.asList("https://example.org/frame"),
            "referenceAudioUrls",Arrays.asList("https://example.org/voice"))),"seedance-2-0","video");
        c.slots("referenceImageUrls:0","referenceAudioUrls:0");
        check(c.get("referenceAudioUrls:0").endpoint.isEmpty());
        c=new Collect();
        String url="https://example.org/asset";
        c.reader.hosted(obj("media_references",Arrays.asList(obj("kind","audio","url",url),
            obj("kind","image","url",url,"mediaEncrypted",true),obj("kind","video","url",url)),
            "inputs",obj("sourceImage",url,"look",url,"prompt",url,"photoCaption",url,"clipboard",url,
                "videoURL","http://example.org/invalid","voice_file",url),
            "template",obj("inputs",Arrays.asList(obj("type","image","name","look")))),obj());
        c.slots("media:0","media:2","template:sourceImage","template:look","template:voice_file");
        check(c.get("media:2").kind.equals("video")&&c.get("template:voice_file").kind.equals("audio"));
        System.out.println("PASS · Android automatic input slots, timing, privacy, original positions, signed URL hints and hosted sources");
    }
}
