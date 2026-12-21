package studio.takechain.queue;

import java.io.*;
import java.util.*;
import org.json.*;

/** Only slot presence, settings and prompts can cross this boundary.
 * Never copy a URL, asset ID, owner or input descriptor from an output. */
final class EmbeddedInputMetadata {
    private int remaining=2048;
    private final JSONObject result=new JSONObject();
    private EmbeddedInputMetadata(){}
    static JSONObject read(InputStream stream,long size,String mime)throws Exception{
        EmbeddedInputMetadata parser=new EmbeddedInputMetadata();
        for(String note:MediaNotes.read(stream,size,mime)){
            try{parser.scan(new JSONObject(note),0);}catch(JSONException ignored){}
        }
        return parser.result.length()>0?parser.result:null;
    }
    private void scan(JSONObject o,int depth)throws JSONException{
        if(o==null||depth>6)return;
        for(Iterator<String> it=o.keys();it.hasNext()&&--remaining>=0;){
            String name=it.next();
            if(name.length()>64)continue;
            String key=name.replaceAll("[^a-zA-Z0-9]","").toLowerCase(Locale.ROOT);
            Object v=o.opt(name);
            if(key.equals("keyframes")&&v instanceof JSONArray){
                scan(((JSONArray)v).optJSONObject(0),depth+1);
            }else if(key.matches("sogni(?:ai|metadata)?|settings|generation|generationsettings|metadata|request|jobrequest|project|job|data|params|parameters|projectparams|generationparams|recipe|input|inputs|arguments|options|config")){
                scan(o.optJSONObject(name),depth+1);
            }else if(key.matches("positiveprompt|prompt|negativeprompt|styleprompt|prompttext|seed|seedused|width|height|steps|guidance|guidancescale|cfg|sampler|scheduler|shift|network|aspectratio|ratio|generateaudio|strength")&&(v instanceof Number||v instanceof Boolean||v instanceof String)){
                Object safe=RecipeStore.clean(v,0);
                if(safe!=null)result.put(key,safe);
            }else if(v instanceof Boolean&&key.matches("has(?:contextimage(?:[1-9]|1[0-6])|reference(?:audio(?:identity)?|video)[1-3]?|keyframeimage[1-8]|startingimage|referenceimage(?:[1-9]|end)?|referencemask|guideimage|cnimage)")){
                result.put(key,v);
            }else if(v instanceof Number&&key.matches("contextimagecount|numcontextimages|reference(?:video|audio)count|frames|framecount|numframes|fps|framerate|duration|durationseconds|videoduration|seconds")){
                double n=((Number)v).doubleValue();
                if(n>0&&n<=65536&&(!key.endsWith("count")||n<=16&&n==(long)n))result.put(key,v);
            }else if(key.equals("keyframeframeindices")&&v instanceof JSONArray){
                JSONArray a=(JSONArray)v;
                boolean valid=a.length()<=8;
                for(int i=0;valid&&i<a.length();i++)valid=a.opt(i) instanceof Integer&&a.optInt(i)>0&&a.optInt(i)<=65536;
                if(valid)result.put(key,a);
            }
        }
    }
}
