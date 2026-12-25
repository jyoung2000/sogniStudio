package studio.takechain.queue;

import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONObject;

// Fixed endpoint only. Never use the saved Sogni key, redirect a bearer
// token or pass error bodies and signed URLs to the diagnostic log.
final class ShotEdit {
 static String request(String ref,String job,String key,String token,String body){
  HttpURLConnection h=null;
  int code=0;
  String result="";
  try{
   if(!ref.matches("[0-9a-f-]{36}")||!key.matches("[!-~]{1,512}"))throw new IOException();
   boolean submit=job.isEmpty();
   if(submit){
    if(!token.matches("[0-9a-f-]{36}")||body.length()>33554432)throw new IOException();
    JSONObject data=new JSONObject(body);
    JSONArray stills=data.getJSONArray("keyframes");
    if(!data.getString("video_uri").startsWith("data:video/mp4;base64,")||stills.length()<1||stills.length()>5)
     throw new IOException();
    for(int i=0;i<stills.length();i++)
     if(!stills.getJSONObject(i).getString("image_uri").startsWith("data:image/jpeg;base64,"))throw new IOException();
   }else if(!job.matches("[A-Za-z0-9_-]{1,128}")||!body.isEmpty())throw new IOException();
   h=(HttpURLConnection)new URL("https://api.ltx.io/v2/video-shot-edit"+(submit?"":"/"+job)).openConnection();
   h.setInstanceFollowRedirects(false);
   h.setUseCaches(false);
   h.setConnectTimeout(15000);
   h.setReadTimeout(120000);
   h.setRequestMethod(submit?"POST":"GET");
   h.setRequestProperty("Authorization","Bearer "+key);
   if(submit){
    h.setRequestProperty("Idempotency-Key",token);
    h.setRequestProperty("Content-Type","application/json");
    byte[] data=body.getBytes(StandardCharsets.UTF_8);
    h.setFixedLengthStreamingMode(data.length);
    h.setDoOutput(true);
    try(OutputStream o=h.getOutputStream()){o.write(data);}
   }
   code=h.getResponseCode();
   if(code>=200&&code<300){
    try(InputStream stream=h.getInputStream();ByteArrayOutputStream buffer=new ByteArrayOutputStream()){
     byte[] bytes=new byte[8192];
     int n;
     while((n=stream.read(bytes))!=-1){
      if(buffer.size()+n>131072)throw new IOException();
      buffer.write(bytes,0,n);
     }
     result=android.util.Base64.encodeToString(buffer.toByteArray(),android.util.Base64.NO_WRAP);
    }
   }
  }catch(Exception ignored){code=0;}finally{if(h!=null)h.disconnect();}
  return "window.tcResponse("+JSONObject.quote(ref)+","+code+",'"+result+"')";
 }
}
