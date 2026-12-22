package studio.takechain.queue;

import android.content.*;
import android.database.Cursor;
import android.database.sqlite.*;
import android.net.Uri;
import android.provider.MediaStore;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;

/** Device-local output hashes. No prompts, account identifiers or network URLs. */
final class ArchiveStore extends SQLiteOpenHelper {
    private static ArchiveStore helper;
    static synchronized SQLiteDatabase db(Context c){
        if(helper==null)helper=new ArchiveStore(c.getApplicationContext());
        return helper.getWritableDatabase();
    }
    private ArchiveStore(Context c){super(c,"archive.db",null,3);}
    @Override public void onCreate(SQLiteDatabase db){
        db.execSQL("CREATE TABLE outputs(hash TEXT PRIMARY KEY, uri TEXT NOT NULL, token TEXT UNIQUE, name TEXT, mime TEXT, created INTEGER, bytes INTEGER, project TEXT, workflow TEXT)");
        db.execSQL("CREATE TABLE sources(source TEXT PRIMARY KEY, hash TEXT NOT NULL)");
        ArchiveInputs.create(db);
        RecipeStore.create(db);
    }
    @Override public void onUpgrade(SQLiteDatabase db,int oldVersion,int newVersion){
        // Preserve all output aliases, including hashes pointing to local exports.
        if(oldVersion<2)ArchiveInputs.create(db);
        if(oldVersion<3)RecipeStore.create(db);
    }
    static MessageDigest digest(){
        try{return MessageDigest.getInstance("SHA-256");}
        catch(NoSuchAlgorithmException e){throw new IllegalStateException();}
    }
    static String hex(byte[] data){
        final String digits="0123456789abcdef";
        StringBuilder b=new StringBuilder();
        for(byte v:data)b.append(digits.charAt((v&255)>>4)).append(digits.charAt(v&15));
        return b.toString();
    }
    static String id(String value){return hex(digest().digest(value.getBytes(StandardCharsets.UTF_8)));}
    static long count(Context c){
        return android.database.DatabaseUtils.longForQuery(db(c),"SELECT COUNT(*) FROM outputs WHERE token IS NOT NULL",null);
    }
    private static String lookup(SQLiteDatabase db,String sql,String key){
        try(Cursor cursor=db.rawQuery(sql,new String[]{key})){
            return cursor.moveToFirst()?cursor.getString(0):null;
        }
    }
    static void markComplete(Context c,String key){
        db(c).execSQL("INSERT OR IGNORE INTO sources VALUES(?,?)",new Object[]{key,"complete"});
    }
    static boolean known(Context c,String key){
        return lookup(db(c),"SELECT hash FROM sources WHERE source=?",key)!=null;
    }
    private static boolean exists(ContentResolver resolver,Uri uri){
        try(Cursor row=resolver.query(uri,new String[]{"_id"},"is_pending=0",null,null)){
            return row!=null&&row.moveToFirst();
        }catch(RuntimeException e){return false;}
    }
    static void list(Context c,JSONObject out,int offset)throws Exception{
        JSONArray items=new JSONArray();
        int consumed=0;
        try(Cursor rows=db(c).rawQuery("SELECT token,name,mime,created,bytes,project,workflow,uri FROM outputs WHERE token IS NOT NULL ORDER BY created DESC, rowid DESC LIMIT 101 OFFSET ?",new String[]{String.valueOf(offset)})){
            while(consumed<100&&rows.moveToNext()){
                consumed++;
                if(!exists(c.getContentResolver(),Uri.parse(rows.getString(7))))continue;
                items.put(new JSONObject().put("id",rows.getString(0)).put("token",rows.getString(0))
                    .put("name",rows.getString(1)).put("mime",rows.getString(2)).put("mimeType",rows.getString(2))
                    .put("created",rows.getLong(3)).put("size",rows.getLong(4))
                    .put("projectId",rows.getString(5)).put("workflowId",rows.getString(6)));
            }
            out.put("items",items).put("next",rows.getCount()>consumed?offset+consumed:JSONObject.NULL);
        }
    }
    // Only account-scoped source hashes can resolve to a backed-up render.
    // Read our own published MediaStore items, including deduplicated files.
    static final class Result {
        final String mime;
        final long size;
        final InputStream stream;
        Result(String mime,long size,InputStream stream){this.mime=mime;this.size=size;this.stream=stream;}
    }
    static Result result(Context c,String source)throws IOException{
        return result(c,source,false);
    }
    static Result result(Context c,String source,boolean video)throws IOException{
        String target=lookup(db(c),"SELECT uri FROM outputs JOIN sources USING(hash) WHERE source=?",source);
        if(target==null)throw new FileNotFoundException();
        Uri uri=Uri.parse(target);
        if(!"content".equals(uri.getScheme())||!"media".equals(uri.getAuthority()))throw new IOException();
        ContentResolver resolver=c.getContentResolver();
        try(Cursor row=resolver.query(uri,new String[]{"_size","mime_type","owner_package_name"},"is_pending=0",null,null)){
            if(row==null||!row.moveToFirst()||!c.getPackageName().equals(row.getString(2)))throw new FileNotFoundException();
            long size=row.getLong(0);
            String mime=row.getString(1);
            if(size<=0||mime==null||(video?!mime.startsWith("video/"):size>96L*1024*1024)||!mime.matches("image/(jpeg|png|webp|gif|avif)|video/(mp4|webm|quicktime)"))
                throw new IOException();
            InputStream in=resolver.openInputStream(uri);
            if(in==null)throw new FileNotFoundException();
            return new Result(mime,size,in);
        }
    }
    // Called on the WebView resource loading thread. No path or URI input.
    static InputStream thumbnail(Context c,String token)throws IOException{
        String target=lookup(db(c),"SELECT uri FROM outputs WHERE token=?",token);
        if(target==null)throw new FileNotFoundException();
        Uri uri=Uri.parse(target);
        if(!"content".equals(uri.getScheme())||!"media".equals(uri.getAuthority()))throw new IOException();
        android.graphics.Bitmap bitmap=c.getContentResolver().loadThumbnail(uri,new android.util.Size(128,128),null);
        try{
            ByteArrayOutputStream bytes=new ByteArrayOutputStream();
            if(!bitmap.compress(android.graphics.Bitmap.CompressFormat.JPEG,85,bytes))throw new IOException();
            return new ByteArrayInputStream(bytes.toByteArray());
        }finally{bitmap.recycle();}
    }
    static boolean open(Context c,String token){
        try(Cursor rows=db(c).rawQuery("SELECT uri,mime FROM outputs WHERE token=?",new String[]{token})){
            if(!rows.moveToFirst())return false;
            Uri uri=Uri.parse(rows.getString(0));
            if(!"content".equals(uri.getScheme())||!"media".equals(uri.getAuthority())||!exists(c.getContentResolver(),uri))return false;
            Intent open=new Intent(Intent.ACTION_VIEW).setDataAndType(uri,rows.getString(1))
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_ACTIVITY_NEW_TASK);
            c.startActivity(open);
            return true;
        }catch(RuntimeException e){return false;}
    }
    private static void publish(Context c,Uri uri)throws IOException{
        ContentValues values=new ContentValues();
        values.put("is_pending",0);
        if(c.getContentResolver().update(uri,values,null,null)!=1)throw new IOException();
    }
    // Normal foreground exports remain usable even if the optional index fails.
    static synchronized boolean local(Context c,Uri uri,String hash,boolean copy)throws IOException{
        try{
            String existing=lookup(db(c),"SELECT uri FROM outputs WHERE hash=?",hash);
            if(!copy&&existing!=null&&exists(c.getContentResolver(),Uri.parse(existing)))return false;
        }catch(SQLiteException ignored){}
        publish(c,uri);
        try{db(c).execSQL("INSERT OR IGNORE INTO outputs(hash,uri) VALUES(?,?)",new Object[]{hash,uri.toString()});}
        catch(SQLiteException ignored){}
        return true;
    }
    // Pre-0.8 exports have no hash yet. Read only our own same-sized files,
    // never scan a user's other albums or request broad storage permission.
    private static void checkPrior(ArchiveJob.Run run,long bytes,boolean video)throws IOException{
        Context c=run.context;
        Uri bucket=video?MediaStore.Video.Media.EXTERNAL_CONTENT_URI:MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
        String folder=video?"Movies/Takechain/":"Pictures/Takechain/";
        ContentResolver resolver=c.getContentResolver();
        try(Cursor rows=resolver.query(bucket,new String[]{"_id"},
            "_size=? AND is_pending=0 AND relative_path=? AND owner_package_name=?",
            new String[]{String.valueOf(bytes),folder,c.getPackageName()},"date_added DESC")){
            byte[] block=new byte[65536];
            int count=0;
            while(rows!=null&&rows.moveToNext()&&count++<12){
                run.check();
                Uri uri=ContentUris.withAppendedId(bucket,rows.getLong(0));
                if(lookup(db(c),"SELECT hash FROM outputs WHERE uri=?",uri.toString())!=null)continue;
                try(InputStream in=resolver.openInputStream(uri)){
                    if(in==null)continue;
                    MessageDigest md=digest();
                    int n;
                    while((n=in.read(block))!=-1){run.check();md.update(block,0,n);}
                    db(c).execSQL("INSERT OR IGNORE INTO outputs(hash,uri) VALUES(?,?)",new Object[]{hex(md.digest()),uri.toString()});
                }catch(FileNotFoundException ignored){}
            }
        }catch(IllegalArgumentException|SecurityException ignored){}
    }
    static boolean commit(ArchiveJob.Run run,Uri uri,String hash,String source,String name,
                          String mime,long bytes,String project,String workflow)throws IOException{
        Context c=run.context;
        SQLiteDatabase db=db(c);
        if(lookup(db,"SELECT uri FROM outputs WHERE hash=?",hash)==null)checkPrior(run,bytes,mime.startsWith("video/"));
        // Serialize the final duplicate check and publication with foreground
        // exports and credential changes, never with an active HTTP transfer.
        synchronized(Main.Keys.class){
            run.check();
            synchronized(ArchiveStore.class){
                db.beginTransaction();
                try{
                    boolean added=lookup(db,"SELECT uri FROM outputs WHERE hash=?",hash)==null;
                    if(added){
                        db.execSQL("INSERT INTO outputs VALUES(?,?,?,?,?,?,?,?,?)",new Object[]{
                            hash,uri.toString(),UUID.randomUUID().toString().replace("-",""),name,mime,
                            System.currentTimeMillis(),bytes,project,workflow});
                    }
                    db.execSQL("INSERT OR IGNORE INTO sources VALUES(?,?)",new Object[]{source,hash});
                    if(added)publish(c,uri);
                    db.setTransactionSuccessful();
                    return added;
                }finally{db.endTransaction();}
            }
        }
    }
}
