package studio.takechain.queue;

import android.app.job.*;
import android.content.*;
import android.os.*;
import java.io.*;
import java.net.HttpURLConnection;
import java.util.concurrent.*;
import org.json.JSONObject;

/** Runs without an Activity, WebView, session token, or credentials in JobInfo. */
public final class ArchiveJob extends JobService {
    private static final int PERIODIC=801, ONCE=802;
    private static final long INTERVAL=15*60*1000L;
    private static final ExecutorService THREAD=Executors.newSingleThreadExecutor();
    private static volatile Run active;
    private static SharedPreferences prefs(Context c){
        return c.getSharedPreferences("gallery_archive",MODE_PRIVATE);
    }
    private static JobScheduler scheduler(Context c){
        return c.getSystemService(JobScheduler.class);
    }
    private static boolean schedule(Context c,boolean recurring,long generation){
        PersistableBundle extras=new PersistableBundle();
        extras.putLong("generation",generation);
        JobInfo.Builder job=new JobInfo.Builder(recurring?PERIODIC:ONCE,new ComponentName(c,ArchiveJob.class))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setExtras(extras);
        if(recurring)job.setPeriodic(INTERVAL).setPersisted(true);
        if(!recurring && Build.VERSION.SDK_INT>=31){
            // A foreground request should run promptly. Quota exhaustion can
            // still defer a one-off job, so fall back to the normal scheduler.
            try{
                if(scheduler(c).schedule(job.setExpedited(true).build())==JobScheduler.RESULT_SUCCESS)return true;
            }catch(RuntimeException ignored){}
            job.setExpedited(false);
        }
        return scheduler(c).schedule(job.build())==JobScheduler.RESULT_SUCCESS;
    }
    // The same lock covers key reads/replacements and all scheduler state changes.
    // A generation invalidates queued work even if cancel races onStartJob.
    static void disable(Context c){
        synchronized(Main.Keys.class){
            SharedPreferences p=prefs(c);
            Run r=active;
            if(r!=null)r.stop();
            p.edit().putBoolean("enabled",false).putLong("generation",p.getLong("generation",0)+1)
                .putString("message","Automatic archiving is off.").commit();
            try{scheduler(c).cancel(ONCE);scheduler(c).cancel(PERIODIC);}catch(RuntimeException ignored){}
        }
    }
    private static String request(Context c,boolean enable){
        synchronized(Main.Keys.class){
            String key=new Main.Keys(c).load();
            if(key==null||key.isEmpty())return "Save a verified API key before archiving.";
            SharedPreferences p=prefs(c);
            long generation=p.getLong("generation",0);
            if(enable && !p.getBoolean("enabled",false)){
                if(!p.edit().putBoolean("enabled",true).commit()||!schedule(c,true,generation)){
                    disable(c);
                    return "Android could not schedule automatic archiving.";
                }
            }
            if(active!=null&&!active.stopped)return "Archive sync is running.";
            if(scheduler(c).getPendingJob(ONCE)!=null)return "Archive sync is queued.";
            if(!schedule(c,false,generation))return "Android could not schedule this sync.";
            return "Archive sync is queued.";
        }
    }
    // Upgrading an installation with backup already on should backfill the
    // existing window immediately. Never start on a new or changed key.
    static void resumeEnabled(Context c){
        final Context app=c.getApplicationContext();
        THREAD.execute(new Runnable(){public void run(){
            synchronized(Main.Keys.class){
                try{
                    SharedPreferences p=prefs(app);
                    if(!p.getBoolean("enabled",false))return;
                    if(scheduler(app).getPendingJob(PERIODIC)==null)schedule(app,true,p.getLong("generation",0));
                    if(!p.getBoolean("recipesChecked",false)||System.currentTimeMillis()-p.getLong("lastSync",0)>=INTERVAL)
                        request(app,false);
                }catch(RuntimeException ignored){}
            }
        }});
    }
    static String command(Context c,String action){
        JSONObject out=new JSONObject();
        try{
            String msg=null;
            if("disable".equals(action))disable(c);
            else if("enable".equals(action)||"sync".equals(action))msg=request(c,"enable".equals(action));
            else if("list".equals(action)||action.matches("list:[0-9]{1,8}"))
                ArchiveStore.list(c,out,"list".equals(action)?0:Integer.parseInt(action.substring(5)));
            else if(action.matches("open:[0-9a-f]{32}"))
                out.put("opened",ArchiveStore.open(c,action.substring(5)));
            SharedPreferences p=prefs(c);
            Run r=active;
            boolean busy=r!=null&&!r.stopped;
            boolean waiting=!busy&&scheduler(c).getPendingJob(ONCE)!=null;
            if(msg==null)msg=busy?"Syncing Sogni media…":waiting?"Waiting for network or Android scheduling.":p.getString("message","Ready to sync.");
            out.put("enabled",p.getBoolean("enabled",false)).put("running",busy||waiting)
               .put("queued",waiting).put("saved",ArchiveStore.count(c)).put("lastSync",p.getLong("lastSync",0))
               .put("referenceCount",ArchiveInputs.count(c)).put("recipeCount",RecipeStore.count(c))
               .put("added",busy?r.added:p.getInt("added",0)).put("skipped",busy?r.skipped:p.getInt("skipped",0))
               .put("failed",busy?r.failed:p.getInt("failed",0)).put("message",msg);
        }catch(Exception e){
            return "{\"enabled\":false,\"running\":false,\"saved\":0,\"lastSync\":0,\"added\":0,\"skipped\":0,\"failed\":1,\"message\":\"Could not access the Android archive.\"}";
        }
        return out.toString();
    }

    static final class Run implements Runnable {
        final ArchiveJob service;
        final JobParameters params;
        final Context context;
        final long deadline=SystemClock.elapsedRealtime()+7*60*1000;
        volatile boolean stopped;
        volatile HttpURLConnection connection;
        volatile int added,skipped,failed;
        long bytes;
        int requests;
        Run(ArchiveJob service,JobParameters params){
            this.service=service;
            this.params=params;
            context=service.getApplicationContext();
        }
        void stop(){
            stopped=true;
            final HttpURLConnection h=connection;
            if(h!=null)new Thread(new Runnable(){public void run(){try{h.disconnect();}catch(RuntimeException ignored){}}},"Archive cancel").start();
        }
        void check()throws IOException{
            if(stopped||SystemClock.elapsedRealtime()>=deadline||bytes>512L*1024*1024||requests>480)
                throw new InterruptedIOException();
        }
        boolean valid(){
            SharedPreferences p=prefs(context);
            return !stopped && params.getExtras().getLong("generation",-1)==p.getLong("generation",0)
                && (params.getJobId()==ONCE||p.getBoolean("enabled",false));
        }
        @Override public void run(){
            try{
                String key;
                synchronized(Main.Keys.class){
                    if(!valid())return;
                    active=this;
                    key=new Main.Keys(context).load();
                }
                String msg;
                if(key==null||key.isEmpty()){
                    failed++;
                    msg="Saved key unavailable. Check Settings.";
                }else{
                    try{
                        new SogniArchive(this,key).sync();
                        msg=failed>0?"Some files could not be saved. Try syncing again.":"Archive sync complete.";
                    }catch(InterruptedIOException limit){
                        msg="Sync paused at a time or transfer limit. Sync again to continue.";
                    }catch(Exception e){
                        failed++;
                        msg="Sync incomplete. Check the network, saved key and free space.";
                    }
                }
                synchronized(Main.Keys.class){
                    if(valid())prefs(context).edit().putLong("lastSync",System.currentTimeMillis()).putBoolean("recipesChecked",true)
                        .putInt("added",added).putInt("skipped",skipped).putInt("failed",failed)
                        .putString("message",msg).commit();
                }
            }finally{
                if(active==this)active=null;
                new Handler(Looper.getMainLooper()).post(new Runnable(){public void run(){
                    if(service.pending.remove(params.getJobId(),Run.this))service.jobFinished(params,false);
                }});
            }
        }
    }

    // JobService callbacks are on Android's main thread. All storage, network
    // and Keystore access happens off-thread, including after device reboot.
    private final java.util.Map<Integer,Run> pending=new java.util.HashMap<>();
    @Override public boolean onStartJob(JobParameters params){
        Run r=new Run(this,params);
        pending.put(params.getJobId(),r);
        THREAD.execute(r);
        return true;
    }
    @Override public boolean onStopJob(JobParameters params){
        Run r=pending.remove(params.getJobId());
        if(r==null)return false;
        r.stop();
        return params.getJobId()==ONCE;
    }
}
