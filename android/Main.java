package studio.takechain.queue;
import android.app.Activity;
import android.content.*;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import android.webkit.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.DigestOutputStream;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
public class Main extends Activity {
 static volatile WebView kept;
 static Export bridge;
 static android.content.MutableContextWrapper wrapper;
 static Main screen;
 static volatile boolean working;
 static volatile String writerId;
 static final String CHANNEL="queue";
 static final String APP_HOST="appassets.androidplatform.net";
 static final String APP_URL="https://"+APP_HOST+"/index.html";
 // The bridge is visible to all frames. There must only be one document, and
 // only APK scripts may execute. The FFmpeg worker needs WASM compilation.
 static final String POLICY="default-src 'none'; base-uri 'none'; form-action 'none'; "+
  "frame-src 'none'; frame-ancestors 'none'; object-src 'none'; "+
  "script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; "+
  "style-src 'self' 'unsafe-inline'; font-src 'self'; "+
  "img-src 'self' https: blob: data:; media-src 'self' https: blob: data:; "+
  "connect-src 'self' https: blob: data: wss://socket.sogni.ai";
 static volatile boolean trustedDocument;
 // Only an authenticated local lookup can issue a URL for the current process.
 static final String videoPrefix="archive-stream/"+java.util.UUID.randomUUID().toString().replace("-","")+"/";
 static WebResourceResponse streamMedia(ArchiveStore.Result file,WebResourceRequest request,java.util.Map<String,String> headers)throws IOException{
  try{
   String range=null;
   for(java.util.Map.Entry<String,String> e:request.getRequestHeaders().entrySet())
    if("Range".equalsIgnoreCase(e.getKey()))range=e.getValue();
   VideoRange bytes=new VideoRange(file.size,range);
   headers.put("Accept-Ranges","bytes");
   headers.put("Content-Length",Long.toString(bytes.length()));
   if(bytes.partial)headers.put("Content-Range","bytes "+bytes.start+"-"+bytes.end+"/"+file.size);
   return new WebResourceResponse(file.mime,null,bytes.partial?206:200,bytes.partial?"Partial Content":"OK",headers,bytes.open(file.stream));
  }catch(IOException|RuntimeException e){file.stream.close();throw e;}
 }
 static WebResourceResponse denied(){
  return new WebResourceResponse("text/plain","UTF-8",403,"Forbidden",
   java.util.Collections.singletonMap("Content-Security-Policy","default-src 'none'"),
   new ByteArrayInputStream(new byte[0]));
 }
 // A receipt is armed only after a saved-key run has committed its exact
 // approved selection. Never persist media, job details or a key here.
 static final QueueRun run=new QueueRun();
 static long lastRendererLoss;
 static SharedPreferences receipt(Context c){return c.getSharedPreferences("queue-recovery",MODE_PRIVATE);}
 static int boot(Context c){
  return android.provider.Settings.Global.getInt(c.getContentResolver(),android.provider.Settings.Global.BOOT_COUNT,-1);
 }
 static void disarm(Context c){receipt(c).edit().clear().commit();}
 // Some devices reclaim the process without redelivering the service.
 // Reclaim only our own recent run, in the same boot, on a foreground launch.
 @Override protected void onResume(){
  super.onResume();
  if(working||run.active())return;
  SharedPreferences saved=receipt(this);
  String token=saved.getString("token",null);
  if(token==null)return;
  try{
   long started=saved.getLong("started",0);
   boolean stopped=false;
   if(android.os.Build.VERSION.SDK_INT>=30){
    for(android.app.ApplicationExitInfo info:getSystemService(android.app.ActivityManager.class)
        .getHistoricalProcessExitReasons(getPackageName(),0,10)){
     if(!getPackageName().equals(info.getProcessName())||info.getTimestamp()<started)continue;
     int reason=info.getReason();
     stopped=reason==android.app.ApplicationExitInfo.REASON_USER_REQUESTED||
             reason==android.app.ApplicationExitInfo.REASON_USER_STOPPED;
     break;
    }
   }
   long age=android.os.SystemClock.elapsedRealtime()-saved.getLong("elapsed",-1);
   if(!QueueRun.recent(age,boot(this),saved.getInt("boot",-1),stopped)){
    disarm(this);return;
   }
   if(!run.redeliver(token))return;
   working=true;
   startForegroundService(new Intent(this,Runner.class).putExtra("run",token).putExtra("message","Resuming your queue…"));
   recoverEngine(getApplicationContext());
  }catch(RuntimeException e){
   if(run.finish(token))working=false;
   disarm(this);
  }
 }
 static android.app.Notification notice(Context c,String text,boolean ongoing){
  android.app.PendingIntent open=android.app.PendingIntent.getActivity(c,0,
   new Intent(c,Main.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP),
   android.app.PendingIntent.FLAG_IMMUTABLE);
  return new android.app.Notification.Builder(c,CHANNEL).setContentTitle("Takechain Studio")
    .setSmallIcon(ongoing?android.R.drawable.stat_sys_download:android.R.drawable.stat_sys_download_done)
    .setContentText(text).setOnlyAlertOnce(true).setContentIntent(open).setOngoing(ongoing).setAutoCancel(!ongoing).build();
 }
 static void inform(Context c,String text,boolean ongoing){
  try{c.getSystemService(android.app.NotificationManager.class).notify(ongoing?42:43,notice(c,text,ongoing));}
  catch(RuntimeException ignored){}
 }
 public static class Runner extends android.app.Service {
  android.os.PowerManager.WakeLock wake;
  final android.os.Handler clock=new android.os.Handler(android.os.Looper.getMainLooper());
  // WebView timers can be deferred when the last Activity disappears.
  // Drive due checks from the service too, using the same one-shot JS timers.
  final Runnable pulse=new Runnable(){
   public void run(){
    if(!run.active())return;
    if(kept!=null&&trustedDocument)kept.evaluateJavascript("window.tcQueuePulse?.()",null);
    clock.postDelayed(this,5000);
   }
  };
  @Override public void onTaskRemoved(Intent root){
   if(run.active()){
    clock.removeCallbacks(pulse);
    clock.post(pulse);
   }
   super.onTaskRemoved(root);
  }
  public android.os.IBinder onBind(Intent i){return null;}
  public int onStartCommand(Intent intent,int flags,int id){
   android.app.NotificationManager manager=getSystemService(android.app.NotificationManager.class);
   manager.createNotificationChannel(new android.app.NotificationChannel(CHANNEL,"Video generation",android.app.NotificationManager.IMPORTANCE_LOW));
   String token=intent==null?null:intent.getStringExtra("run");
   boolean restored=(flags&(START_FLAG_REDELIVERY|START_FLAG_RETRY))!=0&&run.redeliver(token);
   if(restored)working=true;
   String message=restored?"Recovering video queue…":intent==null?"Preparing queue":intent.getStringExtra("message");
   startForeground(42,notice(this,message,true));
   if(!working){stopSelf(id);return START_NOT_STICKY;}
   manager.cancel(43);
   if(wake==null){
    wake=getSystemService(android.os.PowerManager.class).newWakeLock(android.os.PowerManager.PARTIAL_WAKE_LOCK,"Takechain:queue");
    wake.acquire(6L*3600000);
   }
   clock.removeCallbacks(pulse);
   if(run.matches(token))clock.post(pulse);
   if(restored)recoverEngine(getApplicationContext());
   return run.matches(token)?START_REDELIVER_INTENT:START_NOT_STICKY;
  }
  @Override public void onTimeout(int startId,int type){
   stopForeground(STOP_FOREGROUND_REMOVE);
   stopSelf();
   working=false;run.clear();writerId=null;disarm(this);
   inform(this,"Android paused background processing. Open Queue to review.",false);
   releaseEngine();
   if(screen!=null)screen.attachEngine();
  }
  public void onDestroy(){clock.removeCallbacks(pulse);if(wake!=null&&wake.isHeld())wake.release();super.onDestroy();}
 }
 static void recoverEngine(Context app){
  if(kept==null){
   if(screen!=null)screen.attachEngine();
   else engine(app);
  }else if(trustedDocument)kept.evaluateJavascript("window.tcRecoverQueue?.()",null);
  // Stop a service whose renderer could not initialize. Once JS claims the
  // run, the SDK's connection and render timeouts take over.
  new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(new Runnable(){public void run(){
   if(run.expireUnclaimed()){
    disarm(app);working=false;
    inform(app,"Open Queue to review interrupted jobs.",false);
    app.stopService(new Intent(app,Runner.class));
   }
  }},90000);
 }
 static void releaseEngine(){
  WebView old=kept;
  trustedDocument=false;kept=null;
  if(bridge!=null){bridge.shutdown();bridge=null;}
  if(old!=null){
   if(old.getParent() instanceof android.view.ViewGroup)((android.view.ViewGroup)old.getParent()).removeView(old);
   old.destroy();
  }
  if(wrapper!=null)wrapper.setBaseContext(wrapper.getApplicationContext());
  wrapper=null;
  if(screen!=null)screen.web=null;
 }
 protected void onDestroy(){
  if(picker!=null){picker.onReceiveValue(null);picker=null;}
  if(screen==this&&web!=null){
   if(web.getParent() instanceof android.view.ViewGroup)((android.view.ViewGroup)web.getParent()).removeView(web);
   wrapper.setBaseContext(getApplicationContext());screen=null;
   web.setWebChromeClient(null);
  }
  if(screen==this)screen=null;
  super.onDestroy();
 }
 public void onBackPressed(){
  if(web==null||!trustedDocument){moveTaskToBack(true);return;}
  web.evaluateJavascript("(function(){var d=document.querySelector('#bikeDialog[open]')||document.querySelector('dialog[open]');if(d){if(d.dispatchEvent(new Event('cancel',{cancelable:true})))d.close();return true;}return false;})()",
   new ValueCallback<String>(){
    public void onReceiveValue(String result){
     if(screen==Main.this&&!"true".equals(result))moveTaskToBack(true);
    }
   });
 }
 WebView web;
 ValueCallback<Uri[]> picker;
 static final int PICK_MEDIA=5;
 static String assetMime(String path){
  if(path.endsWith(".css"))return "text/css";
  if(path.endsWith(".js")||path.endsWith(".mjs"))return "application/javascript";
  if(path.endsWith(".json"))return "application/json";
  if(path.endsWith(".wasm"))return "application/wasm";
  if(path.endsWith(".svg"))return "image/svg+xml";
  if(path.endsWith(".png"))return "image/png";
  if(path.endsWith(".webp"))return "image/webp";
  return "text/html";
 }
 static Intent mediaPicker(WebChromeClient.FileChooserParams params){
  java.util.Set<String> types=new java.util.LinkedHashSet<>();
  for(String accept:params.getAcceptTypes()){
   for(String piece:accept.split(",")){
    String type=piece.trim().toLowerCase(java.util.Locale.ROOT);
    if(type.startsWith("."))type=MimeTypeMap.getSingleton().getMimeTypeFromExtension(type.substring(1));
    if(type!=null&&type.matches("(audio|video|image)/[a-z0-9.+*_-]+"))types.add(type);
   }
  }
  Intent pick=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
  pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,params.getMode()==WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE);
  pick.setType(types.size()==1?types.iterator().next():"*/*");
  if(types.size()>1)pick.putExtra(Intent.EXTRA_MIME_TYPES,types.toArray(new String[0]));
  // Delegate recording to an installed app. No mic or broad storage access required.
  if(types.contains("audio/*")&&types.size()==1){
   Intent chooser=Intent.createChooser(pick,"Select audio or record a voice");
   chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS,new Intent[]{new Intent(MediaStore.Audio.Media.RECORD_SOUND_ACTION)});
   return chooser;
  }
  return pick;
 }
 public void onCreate(Bundle b){
  super.onCreate(b);
  getWindow().setStatusBarColor(0xffffffff);
  getWindow().setNavigationBarColor(0xffffffff);
  getWindow().getDecorView().setSystemUiVisibility(
   android.view.View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | android.view.View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
  screen=this;
  if(android.os.Build.VERSION.SDK_INT>=33&&checkSelfPermission("android.permission.POST_NOTIFICATIONS")!=0)requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"},15);
  attachEngine();
 }
 private void attachEngine(){
  WebView w=web=engine(this);
  wrapper.setBaseContext(this);
  if(w.getParent() instanceof android.view.ViewGroup)((android.view.ViewGroup)w.getParent()).removeView(w);
  setContentView(w);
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
    try{startActivityForResult(mediaPicker(p),PICK_MEDIA);}
    catch(ActivityNotFoundException e){
     picker=null;cb.onReceiveValue(null);
     android.widget.Toast.makeText(Main.this,"No file picker available",android.widget.Toast.LENGTH_LONG).show();
    }
    return true;
   }
  });
 }
 // One WebView per process. Its bridge owns only the application context.
 // It can be constructed directly by the service with no Activity or window.
 static WebView engine(Context context){
  if(kept!=null)return kept;
  final Context app=context.getApplicationContext();
  wrapper=new MutableContextWrapper(context);
  WebView w=kept=new WebView(wrapper);
  w.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT,false);
  WebSettings s=w.getSettings();s.setJavaScriptEnabled(true);s.setDomStorageEnabled(true);s.setAllowFileAccess(false);s.setAllowContentAccess(false);
  s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
  // The two scrolling feeds start only muted, visible videos.
  s.setMediaPlaybackRequiresUserGesture(false);
  s.setJavaScriptCanOpenWindowsAutomatically(false);s.setSupportMultipleWindows(false);
  w.setImportantForAutofill(android.view.View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
  w.setSaveEnabled(false);
  w.setWebViewClient(new WebViewClient(){
   @Override public boolean onRenderProcessGone(WebView v,RenderProcessGoneDetail detail){
    if(v!=kept)return true;
    releaseEngine();
    long now=android.os.SystemClock.elapsedRealtime();
    boolean retry=(lastRendererLoss==0||now-lastRendererLoss>60000)&&run.rendererLost();
    lastRendererLoss=now;
    if(retry)recoverEngine(app);
    else{
     if(working){
      working=false;run.clear();disarm(app);
      inform(app,writerId==null?"Render interrupted. Open Queue to review.":"Screenwriter interrupted. Check the draft before retrying.",false);
      writerId=null;
      app.stopService(new Intent(app,Runner.class));
     }
     if(screen!=null)screen.attachEngine();
    }
    return true;
   }
   public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){
    return !r.isForMainFrame()||!APP_URL.equals(r.getUrl().toString());
   }
   public void onPageStarted(WebView v,String url,android.graphics.Bitmap icon){
    trustedDocument=APP_URL.equals(url);
    if(!trustedDocument){v.stopLoading();v.removeJavascriptInterface("Takechain");}
   }
   public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){
    Uri u=r.getUrl();
    if(r.isForMainFrame()&&!APP_URL.equals(u.toString()))return denied();
    if(!"https".equals(u.getScheme()))return denied();
    if(!APP_HOST.equals(u.getEncodedAuthority())){
     // Signed HTTPS media and API fetches use the network. CSP also covers
     // WebViews which omit Fetch Metadata request headers and URL redirects.
     for(java.util.Map.Entry<String,String> e:r.getRequestHeaders().entrySet())
      if("Sec-Fetch-Dest".equalsIgnoreCase(e.getKey())&&!e.getValue().matches("empty|image|video|audio|track"))return denied();
     return null;
    }
    try{
     String path=u.getPath().substring(1);
     if(!"GET".equals(r.getMethod())||!path.matches("[a-zA-Z0-9_./-]+")||path.contains("..")||path.startsWith("/"))return denied();
     boolean gallery=trustedDocument&&path.matches("archive-gallery/[0-9a-f]{32}");
     boolean stream=trustedDocument&&path.startsWith(videoPrefix)&&path.substring(videoPrefix.length()).matches("[0-9a-f]{64}");
     boolean result=trustedDocument&&path.matches("archive-result/[0-9a-f]{64}");
     boolean recipes=trustedDocument&&path.matches("archive-recipes/[0-9a-f]{64}/[0-9]{1,9}");
     boolean inputs=recipes||trustedDocument&&path.matches("archive-(input|inputs|projects)/[0-9a-f]{64}");
     java.util.Map<String,String> headers=new java.util.HashMap<>();
     headers.put("Content-Security-Policy",POLICY);
     headers.put("X-Content-Type-Options","nosniff");
     headers.put("Referrer-Policy","no-referrer");
     headers.put("Cache-Control","no-store");
     if(stream)return streamMedia(ArchiveStore.result(app,path.substring(videoPrefix.length()),true),r,headers);
     if(gallery)return streamMedia(ArchiveStore.gallery(app,path.substring("archive-gallery/".length())),r,headers);
     boolean playback=trustedDocument&&path.matches("archive-playback/[0-9a-f]{64}");
     if(result||inputs||playback){
      boolean local=false;
      for(java.util.Map.Entry<String,String> e:r.getRequestHeaders().entrySet())
       if("X-Takechain".equalsIgnoreCase(e.getKey())&&"1".equals(e.getValue()))local=true;
      if(!local)return denied();
      String token=path.substring(path.indexOf('/')+1);

      if(playback){
       ArchiveStore.result(app,token,true).stream.close();
       byte[] body=new org.json.JSONObject().put("path","/"+videoPrefix+token).toString().getBytes(StandardCharsets.UTF_8);
       return new WebResourceResponse("application/json","UTF-8",200,"OK",headers,new ByteArrayInputStream(body));
      }
      ArchiveStore.Result saved=recipes?RecipeStore.page(app,token.substring(0,64),Integer.parseInt(token.substring(65))):result?ArchiveStore.result(app,token):
       path.startsWith("archive-inputs/")?ArchiveInputs.manifest(app,token):
       path.startsWith("archive-projects/")?ArchiveInputs.projects(app,token):ArchiveInputs.read(app,token);
      headers.put("Content-Length",Long.toString(saved.size));
      return new WebResourceResponse(saved.mime,null,200,"OK",headers,saved.stream);
     }
     // Only bundled assets use extension-based MIME detection. Opaque archive
     // routes above provide the verified MediaStore MIME instead.
     String mime=assetMime(path);
     if(mime.equals("text/html")&&!r.isForMainFrame())return denied();
     return new WebResourceResponse(mime,mime.equals("application/wasm")||mime.startsWith("image/")?null:"UTF-8",200,"OK",headers,app.getAssets().open(path));
    }catch(Exception e){return denied();}
   }
  });
  ArchiveJob.resumeEnabled(app);
  bridge=new Export(app,w);
  w.addJavascriptInterface(bridge,"Takechain");
  w.loadUrl(APP_URL);
  return w;
 }
 protected void onActivityResult(int request,int result,Intent d){
  super.onActivityResult(request,result,d);
  if(request!=PICK_MEDIA||picker==null)return;
  Uri[] out=null;
  if(result==RESULT_OK&&d!=null){
   ClipData c=d.getClipData();
   if(c!=null){out=new Uri[c.getItemCount()];for(int i=0;i<out.length;i++)out[i]=c.getItemAt(i).getUri();}
   else if(d.getData()!=null)out=new Uri[]{d.getData()};
   if(out!=null)for(Uri u:out)if(u==null||!"content".equals(u.getScheme())){out=null;break;}
  }
  picker.onReceiveValue(out);picker=null;
 }
 static final class Keys implements LibraryLink.Store {
  private final Context app;
  private final boolean library;
  private final String alias;
  Keys(Context context){this(context,false);}
  Keys(Context context,boolean library){
   app=context.getApplicationContext();this.library=library;
   alias=library?"studio.takechain.library.v1":"studio.takechain.sogni.v1";
  }
  private static final String PROVIDER="AndroidKeyStore";
  private static final String TRANSFORMATION="AES/GCM/NoPadding";
  private static final int IV_SIZE=12,TAG_BITS=128;
  private AtomicFile keyFile(){
   return new AtomicFile(new File(app.getNoBackupFilesDir(),library?"library-link-v1.bin":"sogni-key-v1.bin"));
  }
  private KeyStore keyStore()throws Exception{
   KeyStore store=KeyStore.getInstance(PROVIDER);
   store.load(null);
   return store;
  }
  private SecretKey encryptionKey()throws Exception{
   KeyStore store=keyStore();
   if(store.containsAlias(alias))return (SecretKey)store.getKey(alias,null);
   KeyGenerator generator=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,PROVIDER);
   generator.init(new KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
    .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
    .setRandomizedEncryptionRequired(true).build());
   return generator.generateKey();
  }
  // Sogni calls share the Keys.class lock with the headless archive job.
  // Pairing uses its own key, file and serialized worker.
  public boolean save(String value){
   if(value==null||!value.matches("[!-~]{1,4096}"))return false;
   if(!library&&!value.equals(load()))ArchiveJob.disable(app);
   byte[] clear=value.getBytes(StandardCharsets.UTF_8);
   try{
    Cipher cipher=Cipher.getInstance(TRANSFORMATION);
    cipher.init(Cipher.ENCRYPT_MODE,encryptionKey());
    byte[] iv=cipher.getIV();
    if(iv.length!=IV_SIZE)return false;
    byte[] encrypted=cipher.doFinal(clear);
    byte[] record=Arrays.copyOf(iv,iv.length+encrypted.length);
    System.arraycopy(encrypted,0,record,iv.length,encrypted.length);
    AtomicFile file=keyFile();
    FileOutputStream out=file.startWrite();
    try{
     out.write(record);
     file.finishWrite(out);
    }catch(Exception e){file.failWrite(out);throw e;}
    return Arrays.equals(file.readFully(),record);
   }catch(Exception e){return false;}
   finally{Arrays.fill(clear,(byte)0);}
  }
  public String load(){
   try{
    AtomicFile file=keyFile();
    byte[] record;
    try{record=file.readFully();}
    catch(FileNotFoundException e){return file.getBaseFile().exists()?null:"";}
    int length=record.length-IV_SIZE-TAG_BITS/8;
    if(length<1||length>4096)return null;
    SecretKey key=(SecretKey)keyStore().getKey(alias,null);
    if(key==null)return null;
    Cipher cipher=Cipher.getInstance(TRANSFORMATION);
    cipher.init(Cipher.DECRYPT_MODE,key,new GCMParameterSpec(TAG_BITS,record,0,IV_SIZE));
    byte[] clear=cipher.doFinal(record,IV_SIZE,record.length-IV_SIZE);
    try{return new String(clear,StandardCharsets.UTF_8);}
    finally{Arrays.fill(clear,(byte)0);}
   }catch(Exception e){return null;}
  }
  public boolean forget(){
   if(!library)ArchiveJob.disable(app);
   boolean deleted=false;
   try{
    AtomicFile file=keyFile();
    file.delete();
    deleted=!file.getBaseFile().exists();
   }catch(Exception ignored){}
   try{
    KeyStore store=keyStore();
    if(store.containsAlias(alias))store.deleteEntry(alias);
    return deleted&&!store.containsAlias(alias);
   }catch(Exception e){return false;}
  }
 }
 public static class Export{
  final Context app;
  final WebView web;
  final LibraryLink.Store link;
  Export(Context app,WebView web){this.app=app;this.web=web;link=new Keys(app,true);}
  void runOnUiThread(Runnable work){new android.os.Handler(android.os.Looper.getMainLooper()).post(work);}
  void shutdown(){
   linkWorker.shutdownNow();
   for(org.java_websocket.client.WebSocketClient socket:sockets.values())socket.close();
   discardPending();
  }
  final java.util.concurrent.ThreadPoolExecutor linkWorker=new java.util.concurrent.ThreadPoolExecutor(
   0,1,30,java.util.concurrent.TimeUnit.SECONDS,new java.util.concurrent.ArrayBlockingQueue<Runnable>(8));
  private void libraryReply(String id,LibraryLink.Reply reply){
   final String script="window.tcLibraryResponse("+org.json.JSONObject.quote(id)+","+reply.code+",'"+
     android.util.Base64.encodeToString(reply.body,android.util.Base64.NO_WRAP)+"')";
   runOnUiThread(new Runnable(){public void run(){if(trustedDocument&&kept==web)web.evaluateJavascript(script,null);}});
  }
  @JavascriptInterface public void library(final String id,final String action,final String path,final String body){
   if(!trustedDocument||id==null||id.length()>128)return;
   if(body==null||body.length()>LibraryLink.LIMIT||path==null||path.length()>253||action==null||action.length()>12){
    libraryReply(id,LibraryLink.error(400,"Invalid sync request."));return;
   }
   try{
    linkWorker.execute(new Runnable(){public void run(){
     if(trustedDocument)libraryReply(id,LibraryLink.execute(link,action,path,body));
    }});
   }catch(java.util.concurrent.RejectedExecutionException e){
    libraryReply(id,LibraryLink.error(429,"Library sync is busy. Please try again."));
   }
  }
  @JavascriptInterface public boolean openUpdate(){
   if(!trustedDocument)return false;
   try{
    Uri apk=Uri.parse("https://github.com/jyoung2000/sogniStudio/releases/latest/download/Takechain.apk");
    app.startActivity(new Intent(Intent.ACTION_VIEW,apk).addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    return true;
   }catch(RuntimeException e){return false;}
  }
  @JavascriptInterface public boolean openSearch(String url){
   if(!trustedDocument||url==null||url.length()>4096)return false;
   try{
    Uri u=Uri.parse(url);
    if(!"https".equals(u.getScheme()))return false;
    String host=u.getEncodedAuthority(),path=u.getEncodedPath();
    if(!("duckduckgo.com".equals(host)&&"/".equals(path)&&u.getQueryParameter("q")!=null)&&
       !(("commons.wikimedia.org".equals(host)||"en.wikipedia.org".equals(host))&&path.startsWith("/wiki/")))return false;
    app.startActivity(new Intent(Intent.ACTION_VIEW,u).addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    return true;
   }catch(RuntimeException e){return false;}
  }
  @JavascriptInterface public boolean saveApiKey(String value){
   synchronized(Keys.class){
    if(!trustedDocument||!new Keys(app).save(value))return false;
    ArchiveJob.resumeEnabled(app);
    return true;
   }
  }
  @JavascriptInterface public String loadApiKey(){
   synchronized(Keys.class){return trustedDocument?new Keys(app).load():null;}
  }
  @JavascriptInterface public boolean forgetApiKey(){
   synchronized(Keys.class){return trustedDocument&&new Keys(app).forget();}
  }
  @JavascriptInterface public String archive(String action){
   return trustedDocument?ArchiveJob.command(app,action):"{}";
  }
  // The existing foreground Runner holds the process WebView and a partial
  // wake lock across screen-off and task removal. Writer requests are never
  // redelivered as queue runs or automatically posted a second time.
  @JavascriptInterface public boolean beginWriter(String id){
   if(!trustedDocument||web!=kept||working||id==null||!id.matches("[a-f0-9-]{36}"))return false;
   working=true;writerId=id;
   try{
    app.startForegroundService(new Intent(app,Runner.class).putExtra("message","Screenwriter · Preparing references"));
    return true;
   }catch(RuntimeException e){writerId=null;working=false;return false;}
  }
  @JavascriptInterface public void endWriter(String id,boolean success){
   if(web!=kept||!trustedDocument||id==null||!id.equals(writerId))return;
   writerId=null;working=false;
   app.stopService(new Intent(app,Runner.class));
   inform(app,success?"Screenwriter finished. Open Create to review.":"Screenwriter stopped. Check your draft.",false);
  }
  @JavascriptInterface public boolean exportLog(String text){
   if(!trustedDocument||web!=kept||text==null||text.length()>65536)return false;
   ContentResolver resolver=app.getContentResolver();
   Uri target=null;
   try{
    ContentValues values=new ContentValues();
    values.put("_display_name","Takechain-log-"+System.currentTimeMillis()+".txt");
    values.put("mime_type","text/plain");
    values.put("relative_path","Download/Takechain");
    values.put("is_pending",1);
    target=resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI,values);
    if(target==null)return false;
    try(OutputStream stream=resolver.openOutputStream(target)){
     stream.write(text.getBytes(StandardCharsets.UTF_8));
    }
    values.clear();values.put("is_pending",0);
    if(resolver.update(target,values,null,null)!=1)throw new IOException();
    return true;
   }catch(IOException|RuntimeException e){
    if(target!=null)try{resolver.delete(target,null,null);}catch(RuntimeException ignored){}
    return false;
   }
  }
  @JavascriptInterface public boolean beginQueue(String token){
   if(!trustedDocument||web!=kept||working||!run.begin(token))return false;
   disarm(app);working=true;
   try{
    app.startForegroundService(new Intent(app,Runner.class).putExtra("run",token).putExtra("message","Preparing your batch"));
    return true;
   }catch(RuntimeException e){working=false;run.clear();return false;}
  }
  @JavascriptInterface public boolean armQueue(String token){
   if(!trustedDocument||web!=kept||!run.matches(token))return false;
   return receipt(app).edit().putString("token",token).putInt("boot",boot(app))
     .putLong("started",System.currentTimeMillis()).putLong("elapsed",android.os.SystemClock.elapsedRealtime()).commit();
  }
  @JavascriptInterface public void pauseQueue(){
   if(trustedDocument&&web==kept&&run.active())disarm(app);
  }
  @JavascriptInterface public String recoverQueue(){
   return trustedDocument&&web==kept?run.claim():"";
  }
  @JavascriptInterface public void endQueue(String token,String result){
   if(web!=kept||!trustedDocument||!run.finish(token))return;
   disarm(app);working=false;
   app.stopService(new Intent(app,Runner.class));
   if(!result.isEmpty())inform(app,result,false);
  }
  @JavascriptInterface public void background(final boolean enable, final String message){
   if(web!=kept||!trustedDocument||run.active()||writerId!=null)return;
   working=enable;
   Intent x=new Intent(app,Runner.class).putExtra("message",message);
   if(enable)app.startForegroundService(x);else app.stopService(x);
  }
  @JavascriptInterface public void progress(String message){
   if(working&&trustedDocument&&web==kept)inform(app,message,true);
  }

  @JavascriptInterface public void shotEdit(final String ref,final String job,final String key,final String token,final String body){
   if(!trustedDocument||web!=kept)return;
   new Thread(new Runnable(){public void run(){
    final String script=ShotEdit.request(ref,job,key,token,body);
    runOnUiThread(new Runnable(){public void run(){if(trustedDocument&&web==kept)web.evaluateJavascript(script,null);}});
   }}).start();
  }
  // The WebView can only request discovery, account info and quotes here.
  @JavascriptInterface public void hostedRead(final String id,final String key,final String body,final String session,final String version){
   if(!trustedDocument||web!=kept)return;
   new Thread(new Runnable(){public void run(){
    int code=0;String encoded="",next="";
    java.net.HttpURLConnection h=null;
    try{
     if(key.isEmpty()||!key.equals(loadApiKey())||body.length()>65536||!session.matches("[!-~]{0,512}")||
       !version.matches("2025-(03-26|06-18|11-25)"))throw new IOException();
     org.json.JSONObject rpc=new org.json.JSONObject(body);
     String method=rpc.getString("method");
     if(!"2.0".equals(rpc.getString("jsonrpc"))||!(method.equals("initialize")||
       method.equals("notifications/initialized")||method.equals("tools/list")||
       method.equals("tools/call")&&rpc.getJSONObject("params").getString("name").matches("get_balance|quote")))
      throw new IOException();
     h=(java.net.HttpURLConnection)new java.net.URL("https://mcp.sogni.ai/mcp").openConnection();
     h.setInstanceFollowRedirects(false);h.setUseCaches(false);
     h.setConnectTimeout(15000);h.setReadTimeout(30000);h.setRequestMethod("POST");
     h.setRequestProperty("Authorization","Bearer "+key);
     h.setRequestProperty("User-Agent","Takechain/0.40 Android");
     h.setRequestProperty("Content-Type","application/json");
     h.setRequestProperty("Accept","application/json, text/event-stream");
     h.setRequestProperty("MCP-Protocol-Version",version);
     if(!session.isEmpty())h.setRequestProperty("MCP-Session-Id",session);
     h.setDoOutput(true);
     try(OutputStream o=h.getOutputStream()){o.write(rpc.toString().getBytes("UTF-8"));}
     code=h.getResponseCode();
     if(code>=200&&code<300){
      String sid=h.getHeaderField("MCP-Session-Id");
      if(sid!=null&&sid.matches("[!-~]{1,512}"))next=sid;
      try(InputStream s=h.getInputStream();ByteArrayOutputStream buffer=new ByteArrayOutputStream()){
       byte[] bytes=new byte[8192];int n;
       while((n=s.read(bytes))!=-1){if(buffer.size()+n>2097152)throw new IOException();buffer.write(bytes,0,n);}
       encoded=android.util.Base64.encodeToString(buffer.toByteArray(),2);
      }
     }
    }catch(Exception ignored){code=0;}finally{if(h!=null)h.disconnect();}
    final String js="window.tcResponse("+org.json.JSONObject.quote(id)+","+code+",'"+encoded+"',"+org.json.JSONObject.quote(next)+")";
    runOnUiThread(new Runnable(){public void run(){if(trustedDocument&&web==kept)web.evaluateJavascript(js,null);}});
   }}).start();
  }
  @JavascriptInterface public void rest(final String id,final String url,final String method,final String key,final String mime,final String body){
   restWithIdempotency(id,url,method,key,mime,body,null);
  }
  @JavascriptInterface public void restWithIdempotency(final String id,final String url,final String method,final String key,final String mime,final String body,final String idempotencyKey){
   if(!trustedDocument)return;
   new Thread(new Runnable(){public void run(){
    int code=0;String payload="";
    java.net.HttpURLConnection h=null;
    try{
     java.net.URL u=new java.net.URL(url);
     boolean modelRead="socket.sogni.ai".equals(u.getAuthority())&&"GET".equals(method)&&body.isEmpty()
      &&u.getPath().matches("/api/v[12]/(models/(list|tiers)|artist/projects/sync|size-presets/network/[a-zA-Z0-9_-]+/model/[a-zA-Z0-9_.-]+|status/network/[a-zA-Z0-9_-]+/models)");
     if(!"https".equals(u.getProtocol())||(!"api.sogni.ai".equals(u.getAuthority())&&!modelRead))throw new IOException();
     h=(java.net.HttpURLConnection)u.openConnection();
     boolean chat=u.getPath().equals("/v1/chat/completions");
     h.setConnectTimeout(20000);h.setReadTimeout(chat?600000:60000);h.setInstanceFollowRedirects(false);
     if(chat)h.setRequestProperty("X-Sogni-Nonstream-Keepalive","true");
     h.setRequestMethod(method);h.setRequestProperty("Content-Type",mime);
     h.setRequestProperty("User-Agent","Takechain/0.40 Android");
     SogniHeaders.apply(h,key,idempotencyKey);
     if(!body.isEmpty()){
      byte[] data=body.getBytes("UTF-8");
      h.setDoOutput(true);h.setFixedLengthStreamingMode(data.length);
      try(OutputStream o=h.getOutputStream()){o.write(data);}
     }
     code=h.getResponseCode();
     try(InputStream s=code>=400?h.getErrorStream():h.getInputStream()){
      if(s!=null){ByteArrayOutputStream o=new ByteArrayOutputStream();byte[] bytes=new byte[8192];int n;
       while((n=s.read(bytes))!=-1)o.write(bytes,0,n);
       payload=android.util.Base64.encodeToString(o.toByteArray(),2);}
     }
    }catch(Exception e){code=0;}finally{if(h!=null)h.disconnect();}
    final String script="window.tcResponse("+org.json.JSONObject.quote(id)+","+code+",'"+payload+"')";
    runOnUiThread(new Runnable(){public void run(){if(trustedDocument&&kept==web)web.evaluateJavascript(script,null);}});
   }}).start();
  }
  java.util.Map<String,org.java_websocket.client.WebSocketClient> sockets=new java.util.concurrent.ConcurrentHashMap<>();
  void emit(String id,String event,String data){
   String js="window.tcEvent("+org.json.JSONObject.quote(id)+","+org.json.JSONObject.quote(event)+","+org.json.JSONObject.quote(data)+")";
   runOnUiThread(new Runnable(){public void run(){if(trustedDocument&&kept==web)web.evaluateJavascript(js,null);}});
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
  DigestOutputStream stream; Uri uri; boolean explicitCopy;
  void discardPending(){
   if(stream!=null)try{stream.close();}catch(IOException ignored){}
   if(uri!=null)try{app.getContentResolver().delete(uri,null,null);}catch(RuntimeException ignored){}
   stream=null;uri=null;
  }
  @JavascriptInterface public void start(String name)throws IOException{startOutput(name,false);}
  @JavascriptInterface public void startCopy(String name)throws IOException{startOutput(name,true);}
  private void startOutput(String name,boolean copy)throws IOException{
   explicitCopy=copy;
   if(!name.matches("[A-Za-z0-9-]+[.](mp4|webm|jpg)"))throw new IOException();
   discardPending();
   boolean image=name.endsWith(".jpg");
   ContentValues cv=new ContentValues();
   cv.put("_display_name",name);
   cv.put("mime_type",image?"image/jpeg":name.endsWith(".webm")?"video/webm":"video/mp4");
   cv.put("relative_path",image?"Pictures/Takechain":"Movies/Takechain");
   cv.put("is_pending",1);
   try{
    uri=app.getContentResolver().insert(image?MediaStore.Images.Media.EXTERNAL_CONTENT_URI:MediaStore.Video.Media.EXTERNAL_CONTENT_URI,cv);
    if(uri==null)throw new IOException("Gallery unavailable");
    OutputStream output=app.getContentResolver().openOutputStream(uri);
    if(output==null)throw new IOException("Could not open media");
    stream=new DigestOutputStream(output,ArchiveStore.digest());
   }catch(IOException|RuntimeException e){discardPending();throw e;}
  }
  @JavascriptInterface public void write(String b)throws IOException{
   try{stream.write(android.util.Base64.decode(b,0));}
   catch(IOException|RuntimeException e){discardPending();throw e;}
  }
  @JavascriptInterface public void finish()throws IOException{
   try{
    stream.close();
    String hash=ArchiveStore.hex(stream.getMessageDigest().digest());
    stream=null;
    if(ArchiveStore.local(app,uri,hash,explicitCopy))uri=null;
    else discardPending();
   }catch(IOException|RuntimeException e){discardPending();throw e;}
  }
 }
}
