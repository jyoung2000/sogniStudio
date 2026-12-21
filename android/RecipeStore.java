package studio.takechain.queue;

import android.content.Context;
import android.database.Cursor;
import android.database.DatabaseUtils;
import android.database.sqlite.SQLiteDatabase;
import org.json.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;

/** Private snapshots, one per delivered render or completed Cloud plan. */
final class RecipeStore {
    private RecipeStore(){}
    static void create(SQLiteDatabase db){
        db.execSQL("CREATE TABLE recipes(owner TEXT NOT NULL, source TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(owner,source))");
    }
    static long count(Context context){
        return DatabaseUtils.longForQuery(ArchiveStore.db(context),"SELECT COUNT(*) FROM recipes",null);
    }
    private static volatile JSONArray keys;
    static JSONArray fields(Context context)throws Exception{
        if(keys==null)try(InputStream stream=context.getAssets().open("recipe-fields.json")){
            ByteArrayOutputStream b=new ByteArrayOutputStream();
            byte[] bytes=new byte[4096];
            int n;
            while((n=stream.read(bytes))>0)b.write(bytes,0,n);
            keys=new JSONArray(b.toString("UTF-8"));
        }
        return keys;
    }
    static Object clean(Object value,int depth)throws JSONException{
        if(depth>10||value==null)return null;
        if(value instanceof Number||value instanceof Boolean)return value;
        if(value instanceof String){
            String s=(String)value;
            if(s.length()>100000||s.trim().toLowerCase(Locale.ROOT).matches("(?s)^(data:|blob:|https?://).*"))return null;
            return s.replaceAll("(?i)https?://[^\\s]+[?#][^\\s]+","[link removed]");
        }
        if(value instanceof JSONArray){
            JSONArray a=(JSONArray)value,out=new JSONArray();
            for(int i=0;i<Math.min(a.length(),128);i++)out.put(clean(a.opt(i),depth+1));
            return out;
        }
        if(!(value instanceof JSONObject))return null;
        JSONObject obj=(JSONObject)value,out=new JSONObject();
        if(obj.optBoolean("mediaEncrypted")||obj.optBoolean("sensitiveContentWithheld"))return null;
        for(Iterator<String> it=obj.keys();it.hasNext()&&out.length()<256;){
            String k=it.next();
            if(!k.matches("[a-zA-Z0-9_ .-]{1,100}")||k.matches("(?i).*(constructor|prototype|__proto__|password|secret|credential|api.?key|authorization|cookie|token|wallet|webhook|headers|signature|billing|account).*"))continue;
            out.put(k,clean(obj.opt(k),depth+1));
        }
        return out;
    }
    static void save(Context c,String owner,String source,JSONObject record)throws Exception{
        SQLiteDatabase db=ArchiveStore.db(c);
        try(Cursor cur=db.rawQuery("SELECT body FROM recipes WHERE owner=? AND source=?",new String[]{owner,source})){
            if(cur.moveToFirst()){
                JSONObject prior=new JSONObject(cur.getString(0));
                JSONObject old=prior.optJSONObject("parameters"),now=record.optJSONObject("parameters");
                if(old!=null&&now!=null)for(Iterator<String> it=old.keys();it.hasNext();){
                    String k=it.next();if(!now.has(k))now.put(k,old.opt(k));
                }
                if(!record.has("plan")&&prior.has("plan"))record.put("plan",prior.get("plan"));
            }
        }
        String text=record.toString();
        if(text.getBytes(StandardCharsets.UTF_8).length>1048576)throw new IOException();
        db.execSQL("INSERT OR REPLACE INTO recipes VALUES(?,?,?)",new Object[]{owner,source,text});
    }
    static ArchiveStore.Result page(Context c,String owner,int offset)throws Exception{
        JSONArray records=new JSONArray();
        JSONObject data=new JSONObject().put("records",records);
        try(Cursor cur=ArchiveStore.db(c).rawQuery("SELECT body FROM recipes WHERE owner=? ORDER BY source LIMIT 26 OFFSET ?",new String[]{owner,String.valueOf(offset)})){
            while(cur.moveToNext()){
                if(records.length()==25){data.put("next",offset+25);break;}
                records.put(new JSONObject(cur.getString(0)));
            }
        }
        byte[] body=data.toString().getBytes(StandardCharsets.UTF_8);
        return new ArchiveStore.Result("application/json",body.length,new ByteArrayInputStream(body));
    }
    static JSONObject workflow(String id,JSONObject detail,JSONObject summary)throws Exception{
        JSONObject record=new JSONObject().put("workflow",true).put("renderId","workflow").put("id",id)
            .put("finishedAt",detail.optLong("updateTime",detail.optLong("createTime",System.currentTimeMillis())));
        JSONObject plan=new JSONObject();
        JSONObject req=detail.optJSONObject("request"),input=detail.optJSONObject("input"),template=detail.optJSONObject("template");
        JSONArray refs=null;
        for(JSONObject part:new JSONObject[]{detail,req,input,detail.optJSONObject("plan"),summary}){
            if(part==null)continue;
            if(refs==null)refs=part.optJSONArray("mediaReferences");
            if(refs==null)refs=part.optJSONArray("media_references");
            for(JSONObject base:new JSONObject[]{part.optJSONObject("input"),part.optJSONObject("plan"),part,part.optJSONObject("definition")}){
                if(!plan.has("input")&&base!=null&&base.optJSONArray("steps")!=null){
                    JSONObject clean=(JSONObject)clean(base,0);
                    if(clean==null)continue;
                    clean.remove("mediaReferences");clean.remove("media_references");
                    plan.put("input",clean);
                }
            }
            String name=part.optString("templateId",template==null?"":template.optString("id",""));
            if(part!=detail&&name.isEmpty())name=part.optString("workflowId","");
            JSONObject args=part.optJSONObject("inputs");
            if(!name.isEmpty()&&args!=null&&!plan.has("workflowId")){
                JSONObject copy=(JSONObject)clean(args,0);
                if(copy==null)continue;
                for(Iterator<String> it=args.keys();it.hasNext();){
                    String key=it.next();
                    if(key.matches("[a-zA-Z0-9_ .-]{1,100}")&&args.optString(key,"").startsWith("https://"))
                        copy.put(key,"https://takechain.invalid/template/"+android.net.Uri.encode(key));
                }
                plan.put("workflowId",name).put("inputs",copy);
            }
        }
        if(plan.has("input")){plan.remove("inputs");plan.remove("workflowId");}
        if(refs!=null){
            JSONArray media=new JSONArray();
            for(int i=0;i<Math.min(refs.length(),128);i++){
                JSONObject ref=refs.optJSONObject(i);
                String kind=ref==null?"":ref.optString("kind",ref.optString("type",""));
                media.put(new JSONObject().put("kind",kind).put("url","https://takechain.invalid/media/"+i));
            }
            plan.put("mediaReferences",media);
        }
        if(plan.has("input")||plan.has("workflowId"))record.put("plan",plan);
        JSONArray files=detail.optJSONArray("artifacts"),saved=new JSONArray();
        if(files==null)files=summary.optJSONArray("artifacts");
        for(int i=0;files!=null&&i<files.length();i++){
            JSONObject f=files.optJSONObject(i);
            if(f==null||SogniArchive.withheld(f)||SogniArchive.withheld(f.optJSONObject("result")))continue;
            String key=f.optString("id","");
            saved.put(new JSONObject().put("kind",SogniArchive.kind(f)).put("index",i).put("id",key.matches("[a-zA-Z0-9_-]{1,160}")?key:null));
        }
        return record.put("artifacts",saved);
    }
}
