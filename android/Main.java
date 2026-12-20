package studio.takechain.queue;
import android.app.Activity;
import android.content.*;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.webkit.*;
import java.io.*;
public class Main extends Activity {
 static WebView kept;
 static android.content.MutableContextWrapper wrapper;
 static Main screen;
 static volatile boolean working;
 static final String CHANNEL="queue";
 public static class Runner extends android.app.Service {
  android.os.PowerManager.WakeLock wake;
  public android.os.IBinder onBind(Intent i){return null;}
  public int onStartCommand(Intent intent,int flags,int id){
   android.app.NotificationManager manager=getSystemService(android.app.NotificationManager.class);
   manager.createNotificationChannel(new android.app.NotificationChannel(CHANNEL,"Video generation",android.app.NotificationManager.IMPORTANCE_LOW));
   android.app.PendingIntent open=android.app.PendingIntent.getActivity(this,0,new Intent(this,Main.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),android.app.PendingIntent.FLAG_IMMUTABLE);
   String msg=intent==null?"Processing queue":intent.getStringExtra("message");
   startForeground(42,new android.app.Notification.Builder(this,CHANNEL).setContentTitle("Takechain Studio").setSmallIcon(android.R.drawable.stat_sys_download).setContentText(msg).setContentIntent(open).setOngoing(true).build());
   if(wake==null){wake=getSystemService(android.os.PowerManager.class).newWakeLock(android.os.PowerManager.PARTIAL_WAKE_LOCK,"Takechain:queue");wake.acquire(6L*3600000);}
   if(!working)stopSelf();
   return START_NOT_STICKY;
  }
  public void onDestroy(){if(wake!=null&&wake.isHeld())wake.release();super.onDestroy();}
 }
 protected void onDestroy(){
  if(screen==this){
   if(web.getParent() instanceof android.view.ViewGroup)((android.view.ViewGroup)web.getParent()).removeView(web);
   wrapper.setBaseContext(getApplicationContext());screen=null;
   web.setWebChromeClient(null);
  }
  super.onDestroy();
 }
 public void onBackPressed(){moveTaskToBack(true);}
 WebView web;
 ValueCallback<Uri[]> picker;
 public void onCreate(Bundle b){
  super.onCreate(b);
  screen=this;
  if(android.os.Build.VERSION.SDK_INT>=33&&checkSelfPermission("android.permission.POST_NOTIFICATIONS")!=0)requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"},15);
  boolean fresh=kept==null;
  if(fresh){wrapper=new MutableContextWrapper(this);kept=new WebView(wrapper);}
  wrapper.setBaseContext(this);
  WebView w=web=kept;
  if(w.getParent() instanceof android.view.ViewGroup)((android.view.ViewGroup)w.getParent()).removeView(w);
  setContentView(w);w.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT,false);
  WebSettings s=w.getSettings();s.setJavaScriptEnabled(true);s.setDomStorageEnabled(true);s.setAllowFileAccess(false);s.setAllowContentAccess(false);
  w.setWebViewClient(new WebViewClient(){
   public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){return true;}
   public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){
    Uri u=r.getUrl();if(!"appassets.androidplatform.net".equals(u.getHost()))return null;
    String path=u.getPath().substring(1);
    try{
     if(!path.matches("[a-zA-Z0-9.-]+"))throw new IOException();
     return new WebResourceResponse(path.endsWith(".json")?"application/json":path.endsWith(".js")?"application/javascript":path.endsWith(".wasm")?"application/wasm":"text/html",path.endsWith(".wasm")?null:"UTF-8",getAssets().open(path));
    }catch(Exception e){return new WebResourceResponse("text/plain","UTF-8",null);}
   }
  });
  w.setWebChromeClient(new WebChromeClient(){
   public boolean onJsConfirm(WebView v,String url,String message,final JsResult result){
    if(isFinishing()||isDestroyed()){result.cancel();return true;}
    new android.app.AlertDialog.Builder(Main.this).setTitle("Takechain Studio").setMessage(message)
    .setNegativeButton("Cancel",new DialogInterface.OnClickListener(){public void onClick(DialogInterface d,int i){result.cancel();}})
    .setPositiveButton("Continue",new DialogInterface.OnClickListener(){public void onClick(DialogInterface d,int i){result.confirm();}})
    .setOnCancelListener(new DialogInterface.OnCancelListener(){public void onCancel(DialogInterface d){result.cancel();}}).show();return true;
   }
   public boolean onShowFileChooser(WebView v,ValueCallback<Uri[]> cb,FileChooserParams p){
    if(picker!=null)picker.onReceiveValue(null);picker=cb;
    Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
    String accept=java.util.Arrays.toString(p.getAcceptTypes());i.setType(accept.contains("video")?"video/mp4":accept.contains("audio")?"audio/*":"image/*");
    i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,true);startActivityForResult(i,5);return true;
   }
  });
  if(!fresh)return;
  w.addJavascriptInterface(new Export(),"Takechain");
  w.loadUrl("https://appassets.androidplatform.net/index.html");
 }
 protected void onActivityResult(int request,int result,Intent d){
  super.onActivityResult(request,result,d);
  if(picker==null)return;
  Uri[] out=null;
  if(result==RESULT_OK&&d!=null){
   ClipData c=d.getClipData();
   if(c!=null){out=new Uri[c.getItemCount()];for(int i=0;i<out.length;i++)out[i]=c.getItemAt(i).getUri();}
   else if(d.getData()!=null)out=new Uri[]{d.getData()};
   if(out!=null)for(Uri u:out)if(!"content".equals(u.getScheme())){out=null;break;}
  }
  picker.onReceiveValue(out);picker=null;
 }
 public class Export{
  @JavascriptInterface public void background(final boolean enable, final String message){
   final Context c=getApplicationContext();
   working=enable;
   Intent x=new Intent(c,Runner.class).putExtra("message",message);
   if(enable)c.startForegroundService(x);else c.stopService(x);
  }
  @JavascriptInterface public void progress(String message){
   if(working)getApplicationContext().getSystemService(android.app.NotificationManager.class).notify(42,
    new android.app.Notification.Builder(getApplicationContext(),CHANNEL).setContentTitle("Takechain Studio")
     .setContentText(message).setOngoing(true).setSmallIcon(android.R.drawable.stat_sys_download)
     .setContentIntent(android.app.PendingIntent.getActivity(getApplicationContext(),0,new Intent(getApplicationContext(),Main.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),android.app.PendingIntent.FLAG_IMMUTABLE)).build());
  }

  @JavascriptInterface public void rest(final String id,final String url,final String method,final String key,final String mime,final String body){
   new Thread(new Runnable(){public void run(){
    int code=0;String payload="";
    try{
     java.net.URL u=new java.net.URL(url);
     if(!"https".equals(u.getProtocol())||!"api.sogni.ai".equals(u.getAuthority()))throw new IOException();
     java.net.HttpURLConnection h=(java.net.HttpURLConnection)u.openConnection();
     h.setConnectTimeout(20000);h.setReadTimeout(60000);h.setInstanceFollowRedirects(false);
     h.setRequestMethod(method);h.setRequestProperty("Content-Type",mime);
     h.setRequestProperty("User-Agent","Takechain/0.4 Android");
     if(!key.isEmpty()){if(u.getPath().equals("/v1/chat/completions")||u.getPath().startsWith("/v1/creative-agent/")||u.getPath().equals("/v1/models"))h.setRequestProperty("Authorization","Bearer "+key);else h.setRequestProperty("api-key",key);}
     if(!body.isEmpty()){h.setDoOutput(true);try(OutputStream o=h.getOutputStream()){o.write(body.getBytes("UTF-8"));}}
     code=h.getResponseCode();
     try(InputStream s=code>=400?h.getErrorStream():h.getInputStream()){
      if(s!=null){ByteArrayOutputStream o=new ByteArrayOutputStream();byte[] bytes=new byte[8192];int n;
       while((n=s.read(bytes))!=-1)o.write(bytes,0,n);
       payload=android.util.Base64.encodeToString(o.toByteArray(),2);}
     }finally{h.disconnect();}
    }catch(Exception e){code=0;}
    final String script="window.tcResponse("+org.json.JSONObject.quote(id)+","+code+",'"+payload+"')";
    runOnUiThread(new Runnable(){public void run(){web.evaluateJavascript(script,null);}});
   }}).start();
  }
  java.util.Map<String,org.java_websocket.client.WebSocketClient> sockets=new java.util.concurrent.ConcurrentHashMap<>();
  void emit(String id,String event,String data){
   String js="window.tcEvent("+org.json.JSONObject.quote(id)+","+org.json.JSONObject.quote(event)+","+org.json.JSONObject.quote(data)+")";
   runOnUiThread(new Runnable(){public void run(){web.evaluateJavascript(js,null);}});
  }
  @JavascriptInterface public void connect(final String id,String url,String key){
   java.net.URI u=java.net.URI.create(url);
   if(!"wss".equals(u.getScheme())||!"socket.sogni.ai".equals(u.getAuthority()))throw new IllegalArgumentException();
   org.java_websocket.client.WebSocketClient c=new org.java_websocket.client.WebSocketClient(u,java.util.Collections.singletonMap("api-key",key)){
    public void onOpen(org.java_websocket.handshake.ServerHandshake h){emit(id,"open","");}
    public void onMessage(String m){emit(id,"message",m);}
    public void onMessage(java.nio.ByteBuffer m){onMessage(java.nio.charset.StandardCharsets.UTF_8.decode(m).toString());}
    public void onError(Exception e){emit(id,"error","");}
    public void onClose(int code,String reason,boolean remote){sockets.remove(id);emit(id,"close",String.valueOf(code));}
   };
   sockets.put(id,c);c.connect();
  }
  @JavascriptInterface public void send(String id,String data){sockets.get(id).send(data);}
  @JavascriptInterface public void close(String id){if(sockets.containsKey(id))sockets.get(id).close();}
  OutputStream stream; Uri uri;
  @JavascriptInterface public void start(String name)throws IOException{
   if(!name.matches("[A-Za-z0-9-]+[.](mp4|webm)"))throw new IOException();
   ContentValues cv=new ContentValues();cv.put("_display_name",name);cv.put("mime_type",name.endsWith(".webm")?"video/webm":"video/mp4");cv.put("relative_path","Movies/Takechain");cv.put("is_pending",1);
   uri=getContentResolver().insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI,cv);
   stream=getContentResolver().openOutputStream(uri);
  }
  @JavascriptInterface public void write(String b)throws IOException{stream.write(android.util.Base64.decode(b,0));}
  @JavascriptInterface public void finish()throws IOException{
   stream.close();ContentValues cv=new ContentValues();cv.put("is_pending",0);if(getContentResolver().update(uri,cv,null,null)!=1)throw new IOException("Gallery save failed");
  }
 }
}
