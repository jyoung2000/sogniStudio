package studio.takechain.queue;

import java.util.*;
import org.json.*;

/** Translate only the JSON envelopes read by ReferenceInputs, retaining input order. */
final class ReferenceSlots extends ReferenceInputs {
    private ReferenceSlots(String project,Consumer sink){super(project,sink);}
    @Override Map<String,Object> raw(Object o){
        if(o instanceof String){
            String value=(String)o;
            if(value.length()<=1000000&&value.trim().startsWith("{")&&MediaNotes.bounded(value)){
                try{o=new JSONObject(value);}catch(JSONException ignored){return Collections.emptyMap();}
            }
        }
        if(!(o instanceof JSONObject))return super.raw(o);
        JSONObject json=(JSONObject)o;
        Map<String,Object> result=new LinkedHashMap<>();
        for(Iterator<String> it=json.keys();it.hasNext();){
            String key=it.next();
            if(!json.isNull(key))result.put(key,json.opt(key));
        }
        return result;
    }
    @Override List<Object> list(Object o){
        if(!(o instanceof JSONArray))return super.list(o);
        JSONArray json=(JSONArray)o;
        List<Object> result=new ArrayList<>();
        for(int i=0;i<Math.min(128,json.length());i++)result.add(json.isNull(i)?null:json.opt(i));
        return result;
    }
    private static List<Object> sources(JSONObject snapshot,JSONObject job,List<JSONObject> matchingRows,JSONObject hints){
        // Only rows for the selected worker may supply per-render overrides.
        List<JSONObject> matches=new ArrayList<>();
        matches.add(job);
        matches.addAll(matchingRows);
        List<Object> result=new ArrayList<>(matches);
        for(JSONObject row:matches){
            if(row==null)continue;
            result.add(row.opt("parentRequest"));
            result.add(row.opt("parent_request"));
        }
        result.add(snapshot);
        if(hints!=null)result.add(hints);
        return result;
    }
    static JSONObject settings(android.content.Context context,JSONObject snapshot,JSONObject job,List<JSONObject> matching,JSONObject hints)throws Exception{
        ReferenceSlots reader=new ReferenceSlots("",null);
        JSONObject result=new JSONObject(reader.timingFields(sources(snapshot,job,matching,hints)));
        if(reader.restricted)return null;
        JSONArray fields=RecipeStore.fields(context);
        for(int i=0;i<fields.length();i++){
            String[] names=fields.getString(i).split(" ");
            Object value=RecipeStore.clean(reader.get(names),0);
            if(value!=null)result.put(names[0],value);
        }
        JSONArray frames=new JSONArray();
        for(Object frame:reader.list(reader.get("keyframes"))){
            if(frame instanceof JSONObject&&((JSONObject)frame).optInt("frameIndex")>0)frames.put(((JSONObject)frame).optInt("frameIndex"));
        }
        if(frames.length()>0)result.put("keyframeFrameIndices",frames);
        return result;
    }
    static JSONObject timing(JSONObject snapshot,JSONObject job,List<JSONObject> matchingRows,JSONObject hints){
        return new JSONObject(new ReferenceSlots("",null).timingFields(sources(snapshot,job,matchingRows,hints)));
    }
    static boolean project(JSONObject snapshot,JSONObject job,List<JSONObject> matchingRows,JSONObject hints,
                           String modelId,String media,Consumer sink)throws Exception{
        ReferenceSlots reader=new ReferenceSlots(snapshot.optString("id",""),sink);
        return reader.discover(sources(snapshot,job,matchingRows,hints),modelId==null?"":modelId,media==null?"":media);
    }
    static boolean workflow(JSONObject detail,JSONObject summary,Consumer sink)throws Exception{
        return new ReferenceSlots("",sink).hosted(detail,summary);
    }
}
