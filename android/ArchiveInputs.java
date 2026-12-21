package studio.takechain.queue;

import android.content.Context;
import android.database.Cursor;
import android.database.DatabaseUtils;
import android.database.sqlite.SQLiteDatabase;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Keep raw references private, independent of gallery permissions and deletions.
 * A content hash names one immutable file, while a separate binding identifies
 * each position at which that file was used. No signed URLs or keys on disk.
 */
final class ArchiveInputs {
    private ArchiveInputs(){}
    static void create(SQLiteDatabase db){
        db.execSQL("CREATE TABLE input_blobs(hash TEXT PRIMARY KEY, bytes INTEGER NOT NULL, mime TEXT NOT NULL)");
        db.execSQL("CREATE TABLE input_sources(source TEXT PRIMARY KEY, bucket TEXT NOT NULL, render TEXT NOT NULL, kind TEXT NOT NULL, slot TEXT NOT NULL, hash TEXT NOT NULL)");
        db.execSQL("CREATE INDEX inputs_by_bucket ON input_sources(bucket)");
        db.execSQL("CREATE TABLE input_projects(bucket TEXT PRIMARY KEY, owner TEXT NOT NULL, project TEXT NOT NULL, model TEXT NOT NULL, media TEXT NOT NULL, finished INTEGER NOT NULL, duration REAL, frames REAL, fps REAL)");
        db.execSQL("CREATE INDEX inputs_by_account ON input_projects(owner,finished)");
    }
    static long count(Context c){
        return DatabaseUtils.longForQuery(ArchiveStore.db(c),"SELECT COUNT(*) FROM input_blobs",null);
    }
    private static File folder(Context c){return new File(c.getNoBackupFilesDir(),"references");}
    static void prepare(Context c)throws IOException{
        File directory=folder(c);
        if(!directory.isDirectory()&&!directory.mkdirs())throw new IOException();
        // The archive worker is serialized. Any partial left behind at startup
        // was interrupted before it could be published.
        File[] partials=directory.listFiles(new FilenameFilter(){
            public boolean accept(File dir,String name){return name.endsWith(".part");}
        });
        if(partials!=null)for(File part:partials)part.delete();
    }
    private static File file(Context c,String hash)throws IOException{
        if(hash==null||!hash.matches("[0-9a-f]{64}"))throw new IOException();
        File f=new File(folder(c).getCanonicalFile(),hash);
        if(!f.getCanonicalFile().equals(f.getAbsoluteFile()))throw new IOException();
        return f;
    }
    static final class Binding {
        final String bucket,render,kind,slot,source;
        Binding(String bucket,String render,String kind,String slot)throws IOException{
            if(!bucket.matches("[0-9a-f]{64}")||!render.matches("[A-Za-z0-9_-]{1,160}")||
                !kind.matches("image|video|audio")||!slot.matches("[A-Za-z0-9_.-]+(?::[0-9]{1,3})?|template:[A-Za-z0-9_ .-]{1,100}"))throw new IOException();
            this.bucket=bucket;this.render=render;this.kind=kind;this.slot=slot;
            source=ArchiveStore.id("source/v1/"+bucket+"/"+render+"/"+kind+"/"+slot);
        }
        void bind(SQLiteDatabase db,String hash){
            db.execSQL("INSERT OR REPLACE INTO input_sources VALUES(?,?,?,?,?,?)",
                new Object[]{source,bucket,render,kind,slot,hash});
        }
    }
    private static final String TABLE=" FROM input_sources JOIN input_blobs USING(hash)";
    private static long limit(String kind){return ("video".equals(kind)?512L:32L)*1024*1024;}
    private static boolean present(Context c,String hash,long size)throws IOException{
        File f=file(c,hash);
        return size>0&&f.isFile()&&size==f.length();
    }
    // Only re-use a source already bound by this worker to the exact upload.
    static boolean reuse(ArchiveJob.Run run,Binding binding,String previous)throws IOException{
        Context c=run.context;
        SQLiteDatabase db=ArchiveStore.db(c);
        String hash;
        try(Cursor row=db.rawQuery("SELECT hash,bytes"+TABLE+" WHERE source=? AND kind=?",new String[]{previous,binding.kind})){
            if(!row.moveToFirst())return false;
            hash=row.getString(0);
            if(!present(c,hash,row.getLong(1)))return false;
        }
        if(!binding.source.equals(previous)){
            synchronized(Main.Keys.class){
                run.check();
                binding.bind(db,hash);
            }
        }
        return true;
    }
    static void remember(Context c,String bucket,String owner,String project,String model,String media,long finished,
        Double duration,Double frames,Double fps){
        // No links or generated text. Only expose projects with an input binding.
        if(!project.matches("[A-Za-z0-9_-]{1,160}"))return;
        if(!model.matches("[A-Za-z0-9_.-]{1,160}"))model="";
        if(!media.matches("image|audio|video"))media="";
        ArchiveStore.db(c).execSQL("INSERT OR REPLACE INTO input_projects SELECT ?,?,?,?,?,?,?,?,? "+
            "WHERE EXISTS(SELECT 1 FROM input_sources WHERE bucket=?)",new Object[]{
                bucket,owner,project,model,media,finished,duration,frames,fps,bucket});
    }
    private static ArchiveStore.Result json(JSONObject object){
        byte[] data=object.toString().getBytes(StandardCharsets.UTF_8);
        return new ArchiveStore.Result("application/json",data.length,new ByteArrayInputStream(data));
    }
    static ArchiveStore.Result projects(Context c,String account)throws Exception{
        JSONArray projects=new JSONArray();
        String previous="";
        JSONArray ids=null;
        String sql="SELECT project,model,media,finished,duration,frames,fps,render FROM input_projects JOIN input_sources USING(bucket) "+
            "WHERE owner=? GROUP BY bucket,render ORDER BY finished DESC,project,MIN(input_sources.rowid)";
        try(Cursor rows=ArchiveStore.db(c).rawQuery(sql,new String[]{account})){
            while(rows.moveToNext()){
                String project=rows.getString(0);
                if(!project.equals(previous)){
                    previous=project;
                    ids=new JSONArray();
                    JSONObject info=new JSONObject().put("id",project).put("renderIds",ids)
                        .put("modelId",rows.getString(1)).put("mediaType",rows.getString(2)).put("finishedAt",rows.getLong(3));
                    for(int i=4;i<=6;i++)if(!rows.isNull(i))info.put(rows.getColumnName(i),rows.getDouble(i));
                    projects.put(info);
                }
                ids.put(rows.getString(7));
            }
        }
        return json(new JSONObject().put("projects",projects));
    }
    static ArchiveStore.Result manifest(Context c,String bucket)throws Exception{
        JSONArray items=new JSONArray();
        try(Cursor rows=ArchiveStore.db(c).rawQuery("SELECT render,kind,slot,source,hash,bytes"+TABLE+
                " WHERE bucket=? ORDER BY input_sources.rowid",new String[]{bucket})){
            while(rows.moveToNext()){
                if(!present(c,rows.getString(4),rows.getLong(5)))continue;
                items.put(new JSONObject().put("renderId",rows.getString(0)).put("kind",rows.getString(1))
                    .put("slot",rows.getString(2)).put("source",rows.getString(3)));
            }
        }
        return json(new JSONObject().put("items",items));
    }
    static ArchiveStore.Result read(Context c,String source)throws IOException{
        try(Cursor row=ArchiveStore.db(c).rawQuery("SELECT hash,bytes,mime,kind"+TABLE+" WHERE source=?",new String[]{source})){
            if(!row.moveToFirst())throw new FileNotFoundException();
            String hash=row.getString(0),mime=row.getString(2),kind=row.getString(3);
            long size=row.getLong(1);
            if(size>limit(kind)||!mime.startsWith(kind+"/")||!present(c,hash,size))throw new FileNotFoundException();
            return new ArchiveStore.Result(mime,size,new FileInputStream(file(c,hash)));
        }
    }
    static boolean save(ArchiveJob.Run run,Binding binding,InputStream stream,long length,String declared)throws IOException{
        Context c=run.context;
        long max=limit(binding.kind);
        if(length>max||length==0)throw new IOException();
        BufferedInputStream in=new BufferedInputStream(stream,65536);
        byte[] buffer=new byte[65536];
        in.mark(128);
        int count=0,n;
        while(count<128&&(n=in.read(buffer,count,128-count))!=-1)count+=n;
        String mime=ArchiveMedia.sniff(buffer,count,declared,binding.kind);
        in.reset();
        File tmp=File.createTempFile("input-",".part",folder(c));
        try{
            MessageDigest digest=ArchiveStore.digest();
            long bytes=0;
            try(FileOutputStream out=new FileOutputStream(tmp)){
                while((n=in.read(buffer))!=-1){
                    run.check();
                    bytes+=n;
                    if(bytes>max)throw new IOException();
                    digest.update(buffer,0,n);
                    out.write(buffer,0,n);
                }
                if(bytes<16||(length>=0&&length!=bytes))throw new IOException();
                out.getFD().sync();
            }
            String hash=ArchiveStore.hex(digest.digest());
            SQLiteDatabase db=ArchiveStore.db(c);
            boolean fresh;
            synchronized(Main.Keys.class){
                run.check();
                File target=file(c,hash);
                fresh=!present(c,hash,bytes);
                if(fresh&&!tmp.renameTo(target))throw new IOException();
                db.beginTransaction();
                try{
                    db.execSQL("INSERT OR REPLACE INTO input_blobs VALUES(?,?,?)",new Object[]{hash,bytes,mime});
                    binding.bind(db,hash);
                    db.setTransactionSuccessful();
                }finally{db.endTransaction();}
            }
            run.bytes+=bytes;
            return fresh;
        }finally{tmp.delete();}
    }
}
