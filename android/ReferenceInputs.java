package studio.takechain.queue;

import java.net.URLEncoder;
import java.util.*;
import java.util.regex.*;

/**
 * Reads Sogni request envelopes and emits typed input coordinates in SDK slot
 * order. URLs are short-lived transport hints only. No inspection of output
 * artifacts or free text for links. See history-inputs.js for the web reader.
 */
class ReferenceInputs {
    interface Consumer {
        /** False for an unavailable asset. Stop guessing further optional slots. */
        boolean accept(Input input) throws Exception;
    }
    static final class Input {
        final String slot,kind,url,endpoint,sourceProject,sourceRender;
        final boolean optional;
        Input(String slot,String kind,String url,String endpoint,String project,String render,boolean optional){
            this.slot=slot; this.kind=kind; this.url=url; this.endpoint=endpoint;
            sourceProject=project; sourceRender=render; this.optional=optional;
        }
    }
    private static final String[] ENVELOPES={
        "params","parameters","settings","request","jobrequest","projectparams","generationparams",
        "generationsettings","generationparameters","recipe","input","inputs","arguments","metadata",
        "prompts","result","projectsettings","requestparams","projectrequest","keyframe","options","prompt","plan"
    };
    private final List<Map<String,Object>> rows=new ArrayList<>();
    private final Map<String,Object> typed=new HashMap<>();
    private final Map<String,List<Object>> grouped=new HashMap<>();
    private final Consumer sink;
    private final String project;
    private boolean complete=true;
    boolean restricted;

    ReferenceInputs(String project,Consumer sink){
        this.project=project; this.sink=sink;
        for(String type:new String[]{"image","video","audio"})grouped.put(type,new ArrayList<>());
    }
    // The Android adapter reads org.json lazily. Tests use plain JDK collections.
    @SuppressWarnings("unchecked")
    Map<String,Object> raw(Object o){
        return o instanceof Map?(Map<String,Object>)o:Collections.emptyMap();
    }
    @SuppressWarnings("unchecked")
    List<Object> list(Object o){
        return o instanceof List?(List<Object>)o:Collections.emptyList();
    }
    private static String text(Object value){return value instanceof String?(String)value:"";}
    private static String normal(String name){
        return name.replace("_","").replace("-","").replace(" ","").toLowerCase(Locale.ROOT);
    }
    private static boolean valid(String id){return id.matches("[a-zA-Z0-9_-]{1,160}");}
    private static boolean present(Object o){
        return o!=null&&!Boolean.FALSE.equals(o)&&!"".equals(o)&&!"false".equals(o);
    }
    private static Object first(Object... values){
        for(Object o:values)if(present(o))return o;
        return null;
    }
    private static int number(Object value){
        try{return Integer.parseInt(String.valueOf(value));}catch(NumberFormatException ignored){return 0;}
    }
    private static Object at(List<?> list,int index){return index>=0&&index<list.size()?list.get(index):null;}
    private Map<String,Object> fields(Object o){
        Map<String,Object> result=new HashMap<>();
        for(Map.Entry<String,Object> e:raw(o).entrySet()){
            Object v=e.getValue();
            if(v!=null&&!"".equals(v))result.put(normal(e.getKey()),v);
        }
        return result;
    }
    private static boolean denied(Map<String,Object> m){
        return Boolean.TRUE.equals(m.get("sensitivecontentwithheld"))||Boolean.TRUE.equals(m.get("usercanceled"))
            ||Boolean.TRUE.equals(m.get("mediaencrypted"))||"sensitiveContent".equals(m.get("urlunavailable"))
            ||Boolean.TRUE.equals(m.get("triggerednsfwfilter"))&&!Boolean.TRUE.equals(m.get("nsfwdetected"));
    }
    private boolean blocked(Map<String,Object> m){
        return denied(m)||denied(fields(m.get("result")));
    }
    private void visit(Object o,int depth){
        if(o==null||depth>4||rows.size()>=80)return;
        Map<String,Object> row=fields(o);
        if(row.isEmpty())return;
        if(blocked(row)){restricted=true;return;}
        rows.add(row);
        for(String name:ENVELOPES)if(row.containsKey(name)){
            Object nested=row.get(name);
            if(!name.equals("prompt")||!(nested instanceof String))visit(nested,depth+1);
        }
        Object frame=at(list(row.get("keyframes")),0);
        if(frame!=null&&!fields(frame).containsKey("frameindex"))visit(frame,depth+1);
    }
    Object get(String... keys){
        for(Map<String,Object> row:rows)for(String k:keys){
            Object v=row.get(normal(k));
            if(v!=null)return v;
        }
        return null;
    }
    private double positive(String... keys){
        try{
            double value=Double.parseDouble(String.valueOf(get(keys)));
            if(Double.isFinite(value)&&value>0)return value;
        }catch(NumberFormatException ignored){}
        return 0;
    }
    // Mirror timingParams in history-seconds.mjs. Keep frame counts intact so
    // editing the duration remains a deliberate choice in the Create form.
    Map<String,Number> timingFields(List<?> sources){
        for(Object source:sources)visit(source,0);
        Map<String,Number> result=new HashMap<>();
        if(restricted)return result;
        double frames=positive("frames","frameCount","numFrames","videoFrames","videoFrameCount");
        double fps=positive("fps","frameRate","framesPerSecond","videoFps","videoFrameRate");
        double seconds=positive("duration","durationSeconds","videoDuration","videoDurationSeconds","lengthSeconds","seconds");
        if(seconds==0)seconds=positive("durationMs","durationMilliseconds","videoDurationMs","videoDurationMilliseconds")/1000;
        if(frames>0&&frames<=9007199254740991L&&frames==(long)frames)result.put("frames",(long)frames);
        if(fps>0)result.put("fps",fps);
        if(seconds>0)result.put("duration",seconds);
        return result;
    }
    private void collect(Object item,String name,boolean ordered){
        if(!present(item))return;
        Map<String,Object> d=fields(item);
        for(Object candidate:new Object[]{d.get("slot"),d.get("role"),d.get("inputtype"),d.get("type"),
            d.containsKey("kind")?null:d.get("id"),name}){
            String key=normal(text(candidate));
            if(key.matches("(?:(?:starting|guide|context|cn|keyframe)image|reference(?:image(?:end)?|audio(?:identity)?|video|mask))[0-9]*")){
                typed.put(key,item);return;
            }
        }
        String kind=media(d);
        if(ordered&&grouped.containsKey(kind))grouped.get(kind).add(item);
    }
    private static String media(Map<String,Object> d){
        String kind=text(first(d.get("kind"),d.get("mediatype"),d.get("type"),d.get("contenttype"),d.get("mimetype")));
        return normal(kind).split("/",2)[0];
    }
    private Object field(String name){
        Object url=get(name+"Url",name+"DownloadUrl",name+"SignedUrl");
        Object id=get(name+"Id"),owner=get(name+"JobId"),type=get(name+"ContentType",name+"MimeType");
        Object source=first(get(name),typed.get(normal(name)),url,id,owner,get("has"+name),type);
        if(source==null||first(url,id,owner,type)==null)return source;
        Map<String,Object> d=fields(source);
        if(id!=null)d.putIfAbsent("id",id);
        if(owner!=null)d.putIfAbsent("jobid",owner);
        if(type!=null)d.putIfAbsent("contenttype",type);
        if(source instanceof String&&!source.equals(owner))
            d.putIfAbsent(valid((String)source)?"id":"url",source);
        if(url!=null)d.put("url",url);
        return d;
    }
    private boolean send(Input input)throws Exception{
        boolean found=sink.accept(input);
        if(!found&&!input.optional)complete=false;
        return found;
    }
    private static String url(Object value,Map<String,Object> d){
        String link=text(first(d.get("downloadurl"),d.get("signedurl"),d.get("url"),d.get("src"),d.get("datauri"),d.get("data"),value));
        return link.startsWith("https://")||link.startsWith("data:")?link:"";
    }
    private boolean attach(String kind,String slot,Object value,boolean optional)throws Exception{
        if(!present(value)&&!optional)return false;
        Map<String,Object> d=fields(value);
        if(blocked(d))return false;
        Object owner=first(d.get("projectid"),d.get("jobid"),d.get("uploadjobid"),d.get("sourceprojectid"));
        String id=owner==null?project:text(owner);
        if(!valid(id))return false;
        boolean image=kind.equals("image"),artifact="complete".equals(d.get("type"));
        Object output=first(d.get("renderid"),d.get("outputid"),d.get("sourcerenderid"),d.get("sourceoutputid"),
            artifact?first(d.get("imageid"),d.get("id")):null);
        String path=(image?"/v1/image":"/v1/media")+"/downloadUrl?jobId="+id;
        if(output!=null||artifact){
            // A prior render is a valid source only with both exact coordinates.
            if(id.equals(project)||!valid(text(output)))return false;
            path+="&type=complete&"+(image?"imageId=":"id=")+output;
        }else if(image){
            String explicit=text(d.get("type"));
            String type=owner!=null&&explicit.matches("startingImage|cnImage|referenceImage(?:End)?|referenceMask|contextImage(?:[1-9]|1[0-6])|keyframeImage[1-8]")?explicit:slot;
            String imageId=text(first(d.get("imageid"),d.get("id"),value));
            path+="&type="+type;
            if(valid(imageId)&&!imageId.equals(type))path+="&imageId="+imageId;
        }else{
            String type=kind.equals("video")?"referenceVideo":"referenceAudio";
            String explicit=text(d.get("id"));
            String index=owner!=null&&explicit.matches(type+"[1-3]")?explicit:slot;
            path+="&type="+type+(type.equals(index)?"":"&id="+index);
        }
        String mime=text(first(d.get("contenttype"),d.get("mimetype")));
        if(mime.startsWith(kind+"/")&&mime.length()<60)path+="&contentType="+URLEncoder.encode(mime,"UTF-8");
        return send(new Input(slot,kind,url(value,d),path,output==null?"":id,text(output),optional));
    }
    private void direct(String kind,String slot,Object value)throws Exception{
        Map<String,Object> d=fields(value);
        String uri=url(value,d);
        if(uri.startsWith("https://")&&grouped.containsKey(kind)&&!blocked(d))send(new Input(slot,kind,uri,"","","",false));
    }
    // Keep implicit lookups scoped to known model families. An explicit input
    // still works if a model was added after this build.
    private static int contextLimit(String model){
        if(model.matches(".*qwen.*image.*edit.*|flux2_dev_fp8"))return 3;
        if(model.matches("(?:dark_beast_)?krea2_(?:general|identity)_edit_.*|flux1-dev-kontext_fp8_scaled"))return 2;
        if(model.equals("ming_image_02_design_int8_convrot"))return 1;
        if(model.matches("flux3_image_klein_sd_int8_convrot|seedream-5-.*"))return 10;
        if(model.startsWith("gpt-image-"))return 16;
        return 0;
    }
    boolean discover(List<?> sources,String model,String media)throws Exception{
        for(Object source:sources)visit(source,0);
        if(restricted||!valid(project))return true;
        Object inputs=get("references","refs","mediaReferences","inputMedia","inputAssets","inputFiles");
        int n=0;
        for(Object item:list(inputs)){if(n++>=64)break;collect(item,"",true);}
        for(Map.Entry<String,Object> entry:raw(inputs).entrySet()){
            if(n++>=64)break;
            collect(entry.getValue(),entry.getKey(),false);
        }
        boolean vendor=model.matches("(?:seedance|wan3|happywan|happyhorse).*");
        if(vendor)for(String key:new String[]{"Image","Video","Audio"}){
            String name="reference"+key+"Urls";
            List<Object> urls=list(get(name));
            for(int i=0;i<Math.min(urls.size(),50);i++)direct(normal(key),name+":"+i,urls.get(i));
        }
        String prompt=text(get("positivePrompt","positive","promptText","textPrompt","prompt"));
        boolean h3=model.matches("minimax-h3.*_r2v.*");
        images(model,media,prompt,h3,vendor);
        tracks("video",model,prompt,h3,vendor);
        tracks("audio",model,prompt,h3,vendor);
        if(model.matches("minimax-h3.*_v2v_controlnet.*")){
            attach("video","referenceVideo2",first(field("referenceMaskVideo"),field("referenceVideo2")),false);
            attach("video","referenceVideo3",first(field("controlVideo"),field("referenceVideo3")),false);
        }
        return complete;
    }
    private void images(String model,String media,String prompt,boolean h3,boolean vendor)throws Exception{
        boolean video=media.equals("video"),image=media.equals("image");
        int max=image?contextLimit(model):0;
        boolean guideModel=image&&model.matches("sam3_image_segment_bf16|ming_image_02_design_layer_int8_convrot|birefnet_image_background_removal_fp16|kandinsky_imagesr2_int8_convrot");
        boolean guide=guideModel||image&&model.matches("z_image(?:_turbo)?_bf16|krea2_turbo_fp8_scaled");
        Object start=first(field("startingImage"),field("guideImage"));
        Object src=first(field("sourceImage"),field("inputImage"),field("initImage"));
        Object anchor=first(field("referenceImage"),field("firstFrame"),field("firstFrameImage"),field("startImage"));
        Object end=first(field("referenceImageEnd"),field("lastFrameImage"),field("lastFrame"),field("endImage"));
        List<Object> ordered=vendor?Collections.emptyList():list(get("referenceImages","referenceImageUrls","imageReferences"));
        if(ordered.isEmpty())ordered=grouped.get("image");
        Object primary=guide?first(start,src,anchor,at(ordered,0)):start;
        if(!video&&!Boolean.FALSE.equals(get("hasStartingImage")))
            attach("image","startingImage",primary,primary==null&&guideModel);
        boolean orderedContext=image||h3&&field("contextImage1")!=null;
        Object head=guide?null:video?first(anchor,start,src,field("referenceImage1"),orderedContext?null:at(ordered,0)):anchor;
        List<Object> context=list(get("contextImages","contextImageUrls","contextImageIds"));
        if(context.isEmpty()&&!guide){
            context=ordered;
            if(!orderedContext&&!ordered.isEmpty()&&(head==null||head==ordered.get(0)))context=ordered.subList(1,ordered.size());
        }
        Object asContext=max>0&&head==null?first(src,field("contextImage"),field("referenceImage1")):null;
        boolean infer=head==null&&context.isEmpty()&&asContext==null&&primary==null
            &&field("contextImage1")==null&&field("contextImage2")==null;
        boolean probe=head==null&&!Boolean.FALSE.equals(get("hasReferenceImage"))
            &&(infer&&h3||model.matches(".*_(?:flf|flfa|ia|i)2v(?:_.*)?"));
        boolean found=attach("image","referenceImage",head,probe);
        attach("image","referenceImageEnd",end,end==null&&!Boolean.FALSE.equals(get("hasReferenceImageEnd"))
            &&model.matches(".*_(?:flf|flfa)2v(?:_.*)?"));
        List<Map<String,Object>> frames=new ArrayList<>();
        for(Object item:list(get("keyframes"))){
            Map<String,Object> frame=fields(item);
            if(frame.containsKey("frameindex"))frames.add(frame);
            if(frames.size()>=8)break;
        }
        List<Object> indices=list(get("keyframeFrameIndices"));
        int keys=Math.min(8,Math.max(frames.size(),indices.size()));
        int pictures=0;
        if(h3){
            Matcher mentions=Pattern.compile("(?i)<Picture\\s+([0-9]+)>").matcher(prompt);
            while(mentions.find())pictures=Math.max(pictures,number(mentions.group(1))-keys);
        }
        int count=number(get("contextImageCount","numContextImages"));
        // An explicit first anchor reserves its slot even if its bytes expired.
        int offset=h3&&(head!=null||found)&&field("contextImage1")==null?1:0;
        boolean next=infer&&(max>0||h3)&&count==0;
        int last=h3?9:max>0?max:16;
        for(int i=1+offset;i<=last;i++){
            String slot="contextImage"+i;
            Object value=first(at(context,i-1-offset),field(slot),i==1?asContext:null,field("referenceImage"+i));
            if(value==null&&Boolean.FALSE.equals(get("has"+slot))){next=false;continue;}
            boolean expected=i<=pictures||i-offset<=context.size()||i-offset<=count;
            if(value==null&&!expected&&!next)continue;
            if(!attach("image",slot,value!=null?value:expected?Boolean.TRUE:null,value==null&&!expected))next=false;
        }
        Map<String,Object> cn=fields(first(get("controlNet"),at(list(get("currentControlNetsJob","currentControlNets")),0)));
        if(!blocked(cn))attach("image","cnImage",first(cn.get("image"),cn.get("imageurl"),field("cnImage"),cn.get("hasimage")),false);
        attach("image","referenceMask",first(field("referenceMask"),field("gptImageMask")),false);
        for(int i=0;i<keys;i++){
            Map<String,Object> frame=i<frames.size()?frames.get(i):Collections.emptyMap();
            if(blocked(frame)||number(first(frame.get("frameindex"),at(indices,i)))<=0)continue;
            String slot="keyframeImage"+(i+1);
            attach("image",slot,first(frame.get("image"),frame.get("imageurl"),field(slot),true),false);
        }
    }
    private void tracks(String kind,String model,String prompt,boolean h3,boolean vendor)throws Exception{
        boolean video=kind.equals("video");
        String base=video?"referenceVideo":"referenceAudio";
        if(!video&&field("referenceAudioIdentity")!=null){
            attach(kind,base,field("referenceAudioIdentity"),false);return;
        }
        Object main=first(field(base),field(video?"sourceVideo":"sourceAudio"));
        List<Object> values=new ArrayList<>();
        if(main!=null)values.add(main);
        values.addAll(list(vendor?get(base+"s"):get(base+"s",base+"Urls",base+"Ids")));
        if(values.isEmpty())values=grouped.get(kind);
        boolean numbered=h3&&!(video&&model.contains("prism")&&present(get("extendOutput")));
        int count=number(get(base+"Count"));
        boolean next=numbered&&values.isEmpty()&&field(base+"1")==null&&count==0;
        boolean infer=model.matches(video?".*_v2v(?:_.*)?":".*_(?:a|ia|flfa|s)2v(?:_.*)?");
        for(int i=1;i<=(numbered?3:1);i++){
            String slot=numbered?base+i:base;
            Object value=first(at(values,i-1),field(slot));
            if(value==null&&Boolean.FALSE.equals(get("has"+slot))){next=false;continue;}
            boolean expected=i<=count||h3&&Pattern.compile("(?i)<"+kind+"\\s+"+i+">").matcher(prompt).find();
            if(value==null&&!expected&&!next&&!(i==1&&infer))continue;
            if(!attach(kind,slot,value!=null?value:expected?Boolean.TRUE:null,value==null&&!expected))next=false;
        }
    }
    private static String namedKind(String key){
        // Template argument names can be arbitrary, so never scan text for links.
        String name=key.replaceAll("([a-z])([A-Z])","$1 $2").toLowerCase(Locale.ROOT);
        if(name.matches(".*(?:^|[^a-z])(?:video|movie|clip)(?:[^a-z]|$).*"))return "video";
        if(name.matches(".*(?:^|[^a-z])(?:audio|sound|voice|music)(?:[^a-z]|$).*"))return "audio";
        if(name.matches(".*(?:^|[^a-z])(?:image|photo|picture|portrait|guide|mask|frame)(?:[^a-z]|$).*"))return "image";
        return "";
    }
    boolean hosted(Object detail,Object summary)throws Exception{
        visit(detail,0);visit(summary,0);
        if(restricted)return true;
        List<Object> refs=list(get("mediaReferences"));
        for(int i=0;i<Math.min(refs.size(),128);i++){
            Object ref=refs.get(i);
            direct(media(fields(ref)),"media:"+i,ref);
        }
        Map<String,String> declared=new HashMap<>();
        for(Object spec:list(first(fields(get("template")).get("inputs"),fields(get("inputSchema")).get("inputs")))){
            Map<String,Object> desc=fields(spec);
            declared.put(text(desc.get("name")),media(desc));
        }
        int n=0;
        for(Map.Entry<String,Object> e:raw(get("inputs")).entrySet()){
            if(n++>=128)break;
            String key=e.getKey();
            if(!key.matches("[a-zA-Z0-9_ .-]{1,100}")||!(e.getValue() instanceof String))continue;
            if(key.matches("(?i).*(?:prompt|text|instruction|description|caption|notes|webhook|callback|token|password).*"))continue;
            direct(declared.getOrDefault(key,namedKind(key)),"template:"+key,e.getValue());
        }
        return complete;
    }
}
