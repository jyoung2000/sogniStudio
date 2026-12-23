package studio.takechain.queue;

import android.content.*;
import android.net.Uri;
import android.provider.MediaStore;
import java.io.*;
import java.net.*;
import java.security.*;
import java.util.*;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;

/** Read-only Sogni history client. Signed links and the saved key live in this run only. */
final class SogniArchive {
    private static final String ORIGIN="https://api.sogni.ai";
    private static final String FLOWS="/v1/creative-agent/workflows";
    private static final long MAX_FILE=512L*1024*1024;
    private final ArchiveJob.Run run;
    private final Context context;
    private final String key;
    private final Map<String,String> models=new HashMap<>();
    private final SharedPreferences cursor;
    private String scope;
    private boolean rateLimited;

    SogniArchive(ArchiveJob.Run r,String key){
        run=r;context=r.context;this.key=key;
        cursor=context.getSharedPreferences("gallery_cursors",Context.MODE_PRIVATE);
    }
    private void check()throws IOException{
        run.check();
        if(rateLimited)throw new IOException();
    }
    private static String read(InputStream in,int limit)throws IOException{
        byte[] buffer=new byte[16384];
        ByteArrayOutputStream bytes=new ByteArrayOutputStream();
        int n;
        while((n=in.read(buffer))!=-1){
            if(bytes.size()+n>limit)throw new IOException();
            bytes.write(buffer,0,n);
        }
        return bytes.toString("UTF-8");
    }
    private int request(HttpsURLConnection h)throws IOException{
        run.connection=h;
        check();
        run.requests++;
        h.setUseCaches(false);h.setInstanceFollowRedirects(false);
        h.setConnectTimeout(15000);h.setReadTimeout(30000);
        h.setRequestProperty("Accept-Encoding","identity");
        h.setRequestProperty("User-Agent","Takechain/0.35 Android");
        return h.getResponseCode();
    }
    private void close(HttpsURLConnection h){
        run.connection=null;
        h.disconnect();
    }
    private static final class ApiError extends IOException {
        private static final long serialVersionUID=1L;
        final int status;
        ApiError(int status){this.status=status;}
    }
    private JSONObject api(String path)throws Exception{
        check();
        HttpsURLConnection h=(HttpsURLConnection)new URL(ORIGIN+path).openConnection();
        try{
            if(path.startsWith(FLOWS)||path.equals("/v2/account/me"))h.setRequestProperty("Authorization","Bearer "+key);
            else h.setRequestProperty("api-key",key);
            int status=request(h);
            if(status==429)rateLimited=true;
            if(status!=200)throw new ApiError(status);
            try(InputStream in=h.getInputStream()){
                JSONObject body=new JSONObject(read(in,8*1024*1024));
                if(!"success".equals(body.optString("status")))throw new IOException();
                return body.getJSONObject("data");
            }
        }finally{close(h);}
    }
    private JSONArray recentJobs(String wallet)throws Exception{
        final long day=86400000L;
        String path="/v1/jobs/list?role=artist&address="+wallet+"&state=completed&mediaOnly=true&limit=100&since=";
        // Stay a minute inside the server's seven-day limit, as in the SDK.
        try{
            return api(path+(System.currentTimeMillis()-7*day+60000)).getJSONArray("jobs");
        }catch(ApiError e){
            if(e.status!=400&&e.status!=422)throw e;
            return api(path+(System.currentTimeMillis()-6*day)).getJSONArray("jobs");
        }
    }
    private static String string(JSONObject o,String field){
        return o!=null&&o.opt(field) instanceof String?o.optString(field):"";
    }
    private static String identifier(JSONObject o,String field){
        String value=string(o,field);
        return value.matches("[a-zA-Z0-9_-]{1,160}")?value:"";
    }
    static boolean withheld(JSONObject o){
        return o!=null&&(o.optBoolean("mediaEncrypted")||o.optBoolean("media_encrypted")||o.optBoolean("sensitiveContentWithheld")
            ||o.optBoolean("sensitive_content_withheld")||o.optBoolean("userCanceled")
            ||"sensitiveContent".equals(o.optString("urlUnavailable"))||"sensitiveContent".equals(o.optString("url_unavailable"))
            ||(o.optBoolean("triggeredNSFWFilter")&&!o.optBoolean("nsfwDetected"))
            ||(o.optBoolean("triggered_nsfw_filter")&&!o.optBoolean("nsfw_detected")));
    }
    static String kind(JSONObject item){
        if(item==null)return "";
        for(String prop:new String[]{"mediaType","mimeType","kind","type","contentType","media_type","mime_type","content_type"}){
            String type=item.optString(prop,"").toLowerCase(Locale.ROOT).split("/",2)[0];
            if(type.matches("image|video|audio|model|text"))return type;
        }
        JSONObject result=item.optJSONObject("result");
        if(!string(result,"videoUrl").isEmpty()||!string(result,"video_url").isEmpty())return "video";
        for(String prop:new String[]{"mediaType","media_type","contentType","content_type","mimeType"}){
            String type=string(result,prop).toLowerCase(Locale.ROOT).split("/",2)[0];
            if(type.matches("image|video|audio|model|text"))return type;
        }
        JSONArray files=result==null?null:result.optJSONArray("artifacts");
        Set<String> kinds=new HashSet<>();
        for(int i=0;files!=null&&i<files.length();i++){
            JSONObject file=files.optJSONObject(i);
            if(file!=null&&file.optBoolean("success",true))kinds.add(string(file,"contentType").split("/",2)[0]);
        }
        for(String type:new String[]{"model","video","audio","image"})if(kinds.contains(type))return type;
        String format=string(item,"outputFormat");
        if(format.isEmpty())format=string(result,"outputFormat");
        format=format.toLowerCase(Locale.ROOT);
        if(format.matches("mp4|webm|mov|video/.*"))return "video";
        if(format.matches("jpg|jpeg|png|webp|gif|avif|image/.*"))return "image";
        return "";
    }
    private boolean skip(String source,String type){
        if(ArchiveStore.known(context,source)||(!type.isEmpty()&&!type.matches("image|video"))){run.skipped++;return true;}
        return false;
    }
    private String source(String group,String render){
        return ArchiveStore.id(scope+":"+group+":"+render);
    }
    private static String renderId(JSONObject row){
        for(String key:new String[]{"imgID","imgId","img_id","imageId","image_id","id"}){
            String id=identifier(row,key);
            if(!id.isEmpty())return id;
        }
        return "";
    }
    private static boolean completed(JSONObject job){
        return string(job,"status").matches("jobCompleted|completed");
    }
    private String modelKind(JSONObject model){
        String type=kind(model);
        return type.isEmpty()?models.getOrDefault(identifier(model,"id"),""):type;
    }
    // This map lives for one sync pass. It skips repeated downloads of the
    // exact same signed input in batches. Distinct URLs still deduplicate by
    // content after streaming. The persisted source key contains no URL.
    private final Map<String,String> downloaded=new HashMap<>();
    private final Set<String> absent=new HashSet<>();
    private String prefix;
    private static final class Missing extends IOException {
        private static final long serialVersionUID=1L;
    }
    private boolean inputDownload(String url,ArchiveInputs.Binding binding)throws Exception{
        check();
        if(url.startsWith("data:")){
            int split=url.indexOf(',');
            if(split<1||split>64||url.length()>8*1024*1024||
               !url.substring(0,split).matches("data:"+binding.kind+"/[A-Za-z0-9.+_-]+;base64"))throw new IOException();
            byte[] data;
            try{data=java.util.Base64.getDecoder().decode(url.substring(split+1));}
            catch(IllegalArgumentException e){throw new IOException();}
            return ArchiveInputs.save(run,binding,new ByteArrayInputStream(data),data.length,url.substring(5,split-7));
        }
        HttpsURLConnection h=ArchiveMedia.download(url);
        try{
            int status=request(h);
            if(status==429)rateLimited=true;
            if(status==400||status==403||status==404||status==410)throw new Missing();
            if(status!=200)throw new IOException();
            try(InputStream in=h.getInputStream()){
                return ArchiveInputs.save(run,binding,in,h.getContentLengthLong(),h.getContentType());
            }
        }finally{close(h);}
    }
    private boolean transfer(ReferenceSlots.Input input,ArchiveInputs.Binding binding)throws Exception{
        if(!input.sourceProject.isEmpty()&&!input.sourceRender.isEmpty()){
            // Only an explicit, complete source coordinate permits using an
            // earlier render. Never treat this project's output as an input.
            String origin=source("project:"+input.sourceProject,input.sourceRender);
            try{
                ArchiveStore.Result prior=ArchiveStore.result(context,origin);
                try(InputStream in=prior.stream){
                    return ArchiveInputs.save(run,binding,in,prior.size,prior.mime);
                }
            }catch(IOException ignored){check();}
        }
        if(!input.url.isEmpty()){
            try{return inputDownload(input.url,binding);}
            catch(IOException e){check();if(input.endpoint.isEmpty())throw e;}
        }
        if(!(input.endpoint.startsWith("/v1/image/downloadUrl?")||input.endpoint.startsWith("/v1/media/downloadUrl?")))
            throw new Missing();
        JSONObject signed=api(input.endpoint);
        if(withheld(signed))throw new Missing();
        return inputDownload(string(signed,"downloadUrl"),binding);
    }
    private final class SaveInputs implements ReferenceSlots.Consumer {
        final String bucket,render;
        boolean retry;
        SaveInputs(String bucket,String render){this.bucket=bucket;this.render=render;}
        @Override public boolean accept(ReferenceSlots.Input input)throws Exception{
            check();
            ArchiveInputs.Binding binding=new ArchiveInputs.Binding(bucket,render,input.kind,input.slot);
            String upload=ArchiveStore.id(input.kind+"\n"+input.endpoint+"\n"+input.url);
            if(absent.contains(upload)&&input.optional)return false;
            try{
                String prior=downloaded.get(upload);
                if(ArchiveInputs.reuse(run,binding,binding.source)||
                   (prior!=null&&ArchiveInputs.reuse(run,binding,prior))){
                    run.skipped++;
                }else if(!transfer(input,binding))run.skipped++;
                downloaded.put(upload,binding.source);
                return true;
            }catch(Exception e){
                check(); // Cancellation and rate limits must stop the entire pass.
                int status=e instanceof ApiError?((ApiError)e).status:0;
                if(input.optional&&(e instanceof Missing||status==400||status==404||status==410||status==422)){
                    absent.add(upload);
                }else{retry=true;run.failed++;}
                return false;
            }
        }
    }
    private static Double positive(JSONObject timing,String key){
        double value=timing.optDouble(key,0);
        return value>0&&Double.isFinite(value)?value:null;
    }
    private static String outputLink(JSONObject job){
        for(String candidate:new String[]{string(job,"resultUrl"),string(job,"result_url"),
            string(job.optJSONObject("result"),"videoUrl"),string(job.optJSONObject("result"),"video_url"),string(job.optJSONObject("result"),"url"),
            string(job.optJSONObject("result"),"imageUrl"),string(job,"url")})
            if(candidate.startsWith("https://"))return candidate;
        return "";
    }
    private boolean result(JSONObject job,String project,String output,String source,String type)throws Exception{
        if(skip(source,type))return true;
        String direct=outputLink(job);
        if(!direct.isEmpty()){
            try{download(direct,type,source,project,null);return true;}
            catch(IOException e){check();if(type.isEmpty())throw e;}
        }
        if(type.isEmpty())throw new IOException();
        String path="video".equals(type)?"/v1/media/downloadUrl?jobId="+project+"&id="+output:
            "/v1/image/downloadUrl?jobId="+project+"&imageId="+output;
        JSONObject signed=api(path+"&type=complete");
        if(withheld(signed)){run.skipped++;return false;}
        download(string(signed,"downloadUrl"),type,source,project,null);
        return true;
    }
    // Examine the matching saved result once during discovery. If storage
    // access or parsing fails, API-provided input hints are still sufficient.
    private JSONObject metadata(String source){
        try{
            ArchiveStore.Result output=ArchiveStore.result(context,source);
            try(InputStream in=output.stream){
                return EmbeddedInputMetadata.read(in,output.size,output.mime);
            }
        }catch(Exception e){return null;}
    }
    private void project(List<JSONObject> rows)throws Exception{
        JSONObject parent=rows.get(0).getJSONObject("parentRequest");
        String project=identifier(parent,"id");
        Set<String> blocked=new HashSet<>(),ids=new TreeSet<>();
        for(JSONObject row:rows){
            String id=renderId(row);
            if(withheld(row)||withheld(row.optJSONObject("parentRequest"))||withheld(row.optJSONObject("result")))blocked.add(id);
            ids.add(id);
        }
        if(blocked.containsAll(ids)){run.skipped+=rows.size();return;}
        // New completion keys revisit v1 output-only groups without saving
        // the outputs again. The original per-render keys remain unchanged.
        String version=source("projects-video-v2:"+project,ids.toString());
        String bucket=ArchiveStore.id(prefix+"/project/"+project);
        if(ArchiveStore.known(context,version)){run.skipped+=rows.size();return;}
        // One snapshot can contain more completed outputs than fit in the
        // 100-render listing. Merge duplicate IDs before deciding eligibility.
        JSONObject snapshot;
        boolean listedOnly=false;
        try{snapshot=api("/v2/projects/"+project).getJSONObject("project");}
        catch(ApiError e){
            // The artist listing can outlive project details. Never fall back
            // on a denied request. Retry full details next pass if unavailable.
            if(e.status!=404&&e.status!=410)throw e;
            snapshot=parent;
            listedOnly=true;
        }
        if(withheld(snapshot)||withheld(snapshot.optJSONObject("result"))||!project.equals(identifier(snapshot,"id"))){run.skipped++;return;}
        Map<String,JSONObject> found=new LinkedHashMap<>();
        Map<String,List<JSONObject>> details=new HashMap<>();
        for(String field:new String[]{"completedWorkerJobs","completed_worker_jobs","workerJobs","worker_jobs","jobs"}){
            JSONArray jobs=snapshot.optJSONArray(field);
            for(int i=0;jobs!=null&&i<jobs.length();i++){
                JSONObject job=jobs.optJSONObject(i);
                String id=renderId(job);
                if(id.isEmpty())continue;
                if(withheld(job)||withheld(job.optJSONObject("result"))||withheld(job.optJSONObject("parentRequest")))blocked.add(id);
                if(completed(job)){
                    if(found.putIfAbsent(id,job)==null)details.put(id,new ArrayList<JSONObject>());
                    else details.get(id).add(job);
                }
            }
        }
        for(JSONObject row:rows){
            String id=renderId(row);
            if(found.putIfAbsent(id,row)==null)details.put(id,new ArrayList<JSONObject>());
            else details.get(id).add(row);
        }
        String model=modelKind(snapshot.optJSONObject("model"));
        if(model.isEmpty())model=modelKind(parent.optJSONObject("model"));
        String modelId=string(snapshot.optJSONObject("model"),"id");
        if(modelId.isEmpty())modelId=string(parent.optJSONObject("model"),"id");
        if(modelId.isEmpty())modelId=string(snapshot,"modelId");
        if(modelId.isEmpty())modelId=string(parent,"modelId");
        if(modelId.isEmpty())modelId=string(snapshot,"model_id");
        if(modelId.isEmpty())modelId=string(parent,"model_id");
        if(model.isEmpty())model=models.getOrDefault(modelId,"");
        if(model.isEmpty())model=kind(snapshot);
        if(model.isEmpty())model=kind(parent);
        if(model.isEmpty()&&modelId.startsWith("minimax-h3-"))model="video";
        JSONObject timing=null;
        long finished=snapshot.optLong("endTime",rows.get(0).optLong("endTime",0));
        if(finished>0&&finished<100000000000L)finished*=1000;
        if(finished<=0)finished=System.currentTimeMillis();
        boolean complete=true;
        for(Map.Entry<String,JSONObject> entry:found.entrySet()){
            check();
            String output=entry.getKey();
            if(output.isEmpty()||blocked.contains(output)){run.skipped++;continue;}
            JSONObject job=entry.getValue();
            String source=source("project:"+project,output);
            String type=kind(job);
            for(JSONObject other:details.get(output)){
                if(type.isEmpty())type=kind(other);
                if(outputLink(job).isEmpty()&&!outputLink(other).isEmpty())job.put("resultUrl",outputLink(other));
            }
            if(type.isEmpty())type=model;
            if(type.isEmpty()&&outputLink(job).split("[?#]",2)[0].toLowerCase(Locale.ROOT).matches(".*[.](mp4|mov|webm|m4v)"))type="video";
            // A v1 gallery hit must not skip the input migration. Even if a
            // result is gone, its original references may still be available.
            try{
                if(!result(job,project,output,source,type))continue;
            }catch(Exception e){check();run.failed++;complete=false;}
            check();
            try{
                JSONObject hints=metadata(source);
                List<JSONObject> matching=details.get(output);
                JSONObject settings=ReferenceSlots.settings(context,snapshot,job,matching,hints);
                if(settings==null)continue;
                RecipeStore.save(context,ArchiveStore.id(prefix),source,new JSONObject()
                    .put("id",project).put("renderId",output).put("modelId",modelId).put("mediaType",type)
                    .put("finishedAt",finished).put("parameters",settings));
                SaveInputs inputs=new SaveInputs(bucket,output);
                if(!ReferenceSlots.project(snapshot,job,matching,hints,modelId,type,inputs)||inputs.retry)complete=false;
                if(timing==null||timing.length()==0)timing=ReferenceSlots.timing(snapshot,job,matching,hints);
                ArchiveInputs.remember(context,bucket,ArchiveStore.id(prefix),project,modelId,type,finished,
                    positive(timing,"duration"),positive(timing,"frames"),positive(timing,"fps"));
            }catch(Exception e){check();run.failed++;complete=false;}
        }
        if(complete&&!listedOnly)ArchiveStore.markComplete(context,version);
    }
    private static String artifactId(JSONObject file,int index){
        String id=identifier(file,"id");
        return id.isEmpty()?"#"+index:id;
    }
    private final Set<String> visited=new HashSet<>();
    private void workflow(JSONObject row)throws Exception{
        String workflow=identifier(row,"workflowId");
        if(workflow.isEmpty()||!visited.add(workflow)||withheld(row)||!string(row,"status").matches("completed|partial_failure|succeeded"))return;
        String group="workflow:"+workflow;
        String version=source(group,"with-video-v2:"+row.optLong("updateTime",0)+":"+string(row,"updatedAt")+":"+string(row,"status"));
        if(ArchiveStore.known(context,version)){run.skipped++;return;}
        JSONObject detail=api(FLOWS+"/"+workflow).getJSONObject("workflow");
        if(!workflow.equals(identifier(detail,"workflowId"))||withheld(detail)){run.skipped++;return;}
        JSONArray summary=row.optJSONArray("artifacts"),files=detail.optJSONArray("artifacts");
        if(files==null||files.length()==0)files=summary;
        boolean complete=true;
        try{
            RecipeStore.save(context,ArchiveStore.id(prefix),source(group,"recipe"),RecipeStore.workflow(workflow,detail,row));
            SaveInputs inputs=new SaveInputs(ArchiveStore.id(prefix+"/workflow/"+workflow),"workflow");
            if(!ReferenceSlots.workflow(detail,row,inputs)||inputs.retry)complete=false;
        }catch(Exception e){check();run.failed++;complete=false;}
        if(files==null)files=new JSONArray();
        Set<String> blocked=new HashSet<>();
        for(JSONArray groupFiles:new JSONArray[]{summary,files}){
            for(int i=0;groupFiles!=null&&i<groupFiles.length();i++){
                JSONObject file=groupFiles.optJSONObject(i);
                if(withheld(file)||file!=null&&withheld(file.optJSONObject("result")))blocked.add(artifactId(file,i));
            }
        }
        for(int i=0;i<files.length();i++){
            check();
            JSONObject artifact=files.optJSONObject(i);
            String id=artifactId(artifact,i);
            if(artifact==null||withheld(artifact.optJSONObject("result"))||blocked.contains(id)){run.skipped++;continue;}
            String source=source(group,id),type=kind(artifact);
            if(skip(source,type))continue;
            String url=outputLink(artifact);
            if(url.isEmpty()){run.skipped++;complete=false;continue;}
            try{download(url,type,source,null,workflow);}
            catch(Exception e){check();run.failed++;complete=false;}
        }
        if(complete&&files.length()>0)ArchiveStore.markComplete(context,version);
    }

    // Save only discovery positions, never responses or links. Rotate through
    // unfinished pages so a large backlog or expired first result cannot block
    // all later, still-available files. Revisit the first page on each sync.
    private void position(int project,int offset,int row){
        cursor.edit().putInt(scope+"p",project).putInt(scope+"w",offset).putInt(scope+"r",row).apply();
    }
    void sync()throws Exception{
        JSONObject account=api("/v2/account/me");
        String wallet=identifier(account,"walletAddress");
        if(wallet.isEmpty())wallet=identifier(account.optJSONObject("account"),"walletAddress");
        if(wallet.isEmpty()){
            account=api("/v1/account/me");
            wallet=identifier(account,"walletAddress");
            if(wallet.isEmpty())wallet=identifier(account.optJSONObject("account"),"walletAddress");
        }
        if(wallet.isEmpty())throw new IOException();
        scope=ArchiveStore.id(wallet.toLowerCase(Locale.ROOT));
        prefix="inputs/v1/"+wallet.toLowerCase(Locale.ROOT);
        ArchiveInputs.prepare(context);
        try(InputStream in=context.getAssets().open("models.json")){
            JSONArray catalog=new JSONArray(read(in,1024*1024));
            for(int i=0;i<catalog.length();i++){
                JSONObject item=catalog.getJSONObject(i);
                models.put(item.getString("id"),item.optString("mediaType",""));
            }
        }
        Map<String,List<JSONObject>> groups=new LinkedHashMap<>();
        try{
            JSONArray jobs=recentJobs(wallet);
            for(int i=0;i<jobs.length();i++){
                JSONObject job=jobs.optJSONObject(i);
                if(job==null)continue;
                if(!job.has("parentRequest"))job.put("parentRequest",job.optJSONObject("parent_request"));
                if(string(job,"status").isEmpty())job.put("status","jobCompleted");
                if(!completed(job))continue;
                String id=identifier(job.optJSONObject("parentRequest"),"id");
                if(id.isEmpty())continue;
                if(!groups.containsKey(id))groups.put(id,new ArrayList<JSONObject>());
                groups.get(id).add(job);
            }
        }catch(Exception e){check();run.failed++;}
        List<List<JSONObject>> projects=new ArrayList<>(groups.values());
        int p=cursor.getInt(scope+"p",0);
        int offset=cursor.getInt(scope+"w",0),start=cursor.getInt(scope+"r",0),next=0;
        int seen=0;
        boolean first=true;
        do{
            check();
            int page=first?0:offset;
            JSONArray flows;
            try{
                JSONObject data=api(FLOWS+"?limit=100&offset="+page);
                flows=data.getJSONArray("workflows");
                next=data.isNull("next")?-1:data.optInt("next",-1);
                if(next<=page||flows.length()==0)next=-1;
            }catch(Exception e){check();run.failed++;flows=new JSONArray();next=-1;}
            int initial=page==offset?start:0;
            for(int i=0;i<flows.length()||(first&&seen<projects.size());i++){
                check();
                if(first&&seen<projects.size()){
                    int idx=(p+seen++)%projects.size();
                    position((idx+1)%projects.size(),offset,start);
                    try{project(projects.get(idx));}catch(Exception e){check();run.failed++;}
                }
                if(i<flows.length()){
                    int idx=(initial+i)%flows.length();
                    if(page==offset)position(seen<projects.size()?(p+seen)%projects.size():0,page,(idx+1)%flows.length());
                    try{workflow(flows.getJSONObject(idx));}catch(Exception e){check();run.failed++;}
                }
            }
            if(first&&offset>0&&next>0)next=offset;
            first=false;offset=next;start=0;
            position(0,Math.max(0,next),0);
        }while(next>0);
    }

    private void download(String url,String expected,String source,String project,String workflow)throws Exception{
        check();
        HttpsURLConnection h=ArchiveMedia.download(url);
        Uri uri=null;
        ContentResolver resolver=context.getContentResolver();
        try{
            if(request(h)!=200)throw new IOException();
            long length=h.getContentLengthLong();
            if(length>MAX_FILE||length==0)throw new IOException();
            try(BufferedInputStream in=new BufferedInputStream(h.getInputStream(),65536)){
                byte[] buffer=new byte[65536];
                in.mark(128);
                int count=0,n;
                while(count<128&&(n=in.read(buffer,count,128-count))!=-1)count+=n;
                String mime=ArchiveMedia.sniff(buffer,count,h.getContentType(),expected);
                in.reset();
                boolean video=mime.startsWith("video/");
                String suffix=mime.substring(mime.indexOf('/')+1).replace("jpeg","jpg").replace("quicktime","mov");
                String name="Takechain-"+System.currentTimeMillis()+"-"+source.substring(0,10)+"."+suffix;
                ContentValues cv=new ContentValues();
                cv.put("_display_name",name);cv.put("mime_type",mime);cv.put("is_pending",1);
                cv.put("relative_path",video?"Movies/Takechain":"Pictures/Takechain");
                uri=resolver.insert(video?MediaStore.Video.Media.EXTERNAL_CONTENT_URI:MediaStore.Images.Media.EXTERNAL_CONTENT_URI,cv);
                if(uri==null)throw new IOException();
                MessageDigest digest=ArchiveStore.digest();
                long bytes=0;
                try(OutputStream out=resolver.openOutputStream(uri)){
                    if(out==null)throw new IOException();
                    while((n=in.read(buffer))!=-1){
                        check();
                        bytes+=n;
                        if(bytes>MAX_FILE)throw new IOException();
                        digest.update(buffer,0,n);
                        out.write(buffer,0,n);
                    }
                }
                if(bytes<32||(length>=0&&length!=bytes))throw new IOException();
                if(ArchiveStore.commit(run,uri,ArchiveStore.hex(digest.digest()),source,name,mime,bytes,project,workflow)){
                    run.added++;uri=null;
                }else run.skipped++;
                // Apply the pass budget between files, not half-way through a
                // large video which could otherwise starve the next run.
                run.bytes+=bytes;
            }
        }finally{
            if(uri!=null)try{resolver.delete(uri,null,null);}catch(RuntimeException ignored){}
            close(h);
        }
    }
}
