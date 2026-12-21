package studio.takechain.queue;

import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Objects;

/** Test request setup without making network calls or loading Android classes. */
public final class SogniHeadersTest {
 private static final String WORKFLOWS="/v1/creative-agent/workflows";
 private static final String UID="4f005c51-33e6-4418-ad6d-467f40a55b4a";
 private static final class Stub extends HttpURLConnection {
  Stub(String path,String method)throws IOException{
   super(new URL("https://api.sogni.ai"+path));
   setRequestMethod(method);
  }
  public void connect(){throw new AssertionError("No network");}
  public void disconnect(){}
  public boolean usingProxy(){return false;}
 }
 private static void verify(String method,String path,String key)throws IOException{
  Stub h=new Stub(path,method);
  SogniHeaders.apply(h,"fixture",key);
  if(!"Bearer fixture".equals(h.getRequestProperty("Authorization"))
      ||h.getRequestProperty("api-key")!=null
      ||!Objects.equals(key,h.getRequestProperty("Idempotency-Key"))
      ||!path.equals(h.getURL().getFile()))throw new AssertionError(path);
 }
 private static void deny(String method,String path,String key)throws IOException{
  Stub h=new Stub(path,method);
  try{SogniHeaders.apply(h,"fixture",key);throw new AssertionError(path);}
  catch(IOException expected){if(!h.getRequestProperties().isEmpty())throw new AssertionError(path);}
 }
 public static void main(String[] args)throws IOException{
  verify("GET",WORKFLOWS+"/templates?limit=100&offset=200",null);
  verify("GET",WORKFLOWS+"?limit=100&offset=100",null);
  verify("GET",WORKFLOWS+"/wf_1-2",null);
  verify("POST",WORKFLOWS,UID);
  verify("POST",WORKFLOWS+"/wf_1-2/resume","retry:1");
  verify("POST",WORKFLOWS+"/wf_1-2/confirm-cost","confirm.1");
  verify("POST",WORKFLOWS+"/wf_1-2/cancel",null);
  deny("GET",WORKFLOWS,UID);
  deny("POST",WORKFLOWS,"");
  deny("POST",WORKFLOWS,"bad\r\nX-Other: value");
  deny("POST",WORKFLOWS+"/../resume",UID);
  deny("POST","/v1/chat/completions",UID);
  for(String path:new String[]{"/v1/jobs/list","/v1/image/uploadUrl?jobId=a&imageId=1&type=contextImage1",
      "/v1/media/uploadUrl?jobId=a&id=1&type=referenceVideo","/v1/image/downloadUrl?jobId=a&imageId=1",
      "/v1/media/downloadUrl?jobId=a&id=1"}){
   Stub legacy=new Stub(path,"GET");
   SogniHeaders.apply(legacy,"fixture",null);
   if(!"fixture".equals(legacy.getRequestProperty("api-key"))
       ||legacy.getRequestProperty("Authorization")!=null
       ||!path.equals(legacy.getURL().getFile()))throw new AssertionError(path);
  }
  System.out.println("PASS · Android workflow headers, pagination, idempotency and media URLs");
 }
}
