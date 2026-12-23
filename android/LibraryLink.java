package studio.takechain.queue;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Proxy;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.Base64;
import javax.net.ssl.HostnameVerifier;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLSession;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;
import org.json.JSONObject;

/** One private sync endpoint. No Sogni key, app cookies or system trust changes. */
final class LibraryLink {
    static final int LIMIT=600*1024;
    private static final String HUB="[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}";
    private static final String INDEX="/library/index";

    interface Store {
        String load();
        boolean save(String value);
        boolean forget();
    }

    static final class Reply {
        final int code;
        final byte[] body;
        Reply(int status,byte[] bytes){code=status;body=bytes;}
    }

    private static Reply json(int code,String text){
        return new Reply(code,text.getBytes(StandardCharsets.UTF_8));
    }
    static Reply error(int code,String text){
        return json(code,"{\"error\":"+JSONObject.quote(text)+"}");
    }
    private static Reply status(String host,String hub){
        return json(200,"{\"enabled\":"+!host.isEmpty()+",\"host\":"+JSONObject.quote(host)+",\"hub\":"+JSONObject.quote(hub)+"}");
    }

    // Require a canonical dotted-decimal host. No DNS, URLs, ports or IPv4 shorthands.
    static boolean isPrivate(String host){
        if(host==null||host.length()>15)return false;
        String[] parts=host.split("[.]",-1);
        if(parts.length!=4)return false;
        int[] ip=new int[4];
        for(int i=0;i<4;i++){
            if(!parts[i].matches("0|[1-9][0-9]{0,2}"))return false;
            ip[i]=Integer.parseInt(parts[i]);
            if(ip[i]>255)return false;
        }
        return ip[0]==10||(ip[0]==172&&ip[1]>=16&&ip[1]<=31)||(ip[0]==192&&ip[1]==168);
    }
    static boolean isCode(String code){
        if(code==null||!code.matches("[a-zA-Z0-9_-]{43}[.][a-zA-Z0-9_-]{43}"))return false;
        for(String part:code.split("[.]")){
            byte[] value=Base64.getUrlDecoder().decode(part);
            if(!part.equals(Base64.getUrlEncoder().withoutPadding().encodeToString(value)))return false;
        }
        return true;
    }

    // The out-of-band code binds the full DER certificate to the chosen address.
    // Check the pin before sending a bearer token and again on any resumed session.
    static final class Peer implements X509TrustManager,HostnameVerifier {
        private final String host;
        private final byte[] digest;
        Peer(String host,String fingerprint){
            this.host=host;
            digest=Base64.getUrlDecoder().decode(fingerprint);
        }
        private void check(X509Certificate cert)throws CertificateException {
            try{
                cert.checkValidity();
                if(!MessageDigest.isEqual(digest,MessageDigest.getInstance("SHA-256").digest(cert.getEncoded())))
                    throw new CertificateException("Wrong Docker certificate");
            }catch(java.security.GeneralSecurityException e){throw new CertificateException(e);}
        }
        public void checkServerTrusted(X509Certificate[] chain,String authType)throws CertificateException {
            if(chain==null||chain.length==0)throw new CertificateException("Missing Docker certificate");
            check(chain[0]);
        }
        public boolean verify(String name,SSLSession session){
            if(!host.equals(name))return false;
            try{
                check((X509Certificate)session.getPeerCertificates()[0]);
                return true;
            }catch(Exception e){return false;}
        }
        public void checkClientTrusted(X509Certificate[] chain,String authType)throws CertificateException {
            throw new CertificateException("Client certificates are unsupported");
        }
        public X509Certificate[] getAcceptedIssuers(){return new X509Certificate[0];}
    }

    static boolean tunnel(String host,String client,String secret){
        return host.length()<=253&&host.matches("([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?[.])+[A-Za-z]{2,63}")
            &&client.matches("[A-Za-z0-9_.-]{8,160}")&&secret.matches("[A-Za-z0-9_+=/-]{16,256}");
    }
    private static Reply post(String host,String code,String path,String body,String client,String secret,boolean studioLAN)throws Exception {
        boolean local=isPrivate(host);
        if((!local&&!tunnel(host,client,secret))||!isCode(code)||!path.matches("/library/(index|read|chunk|commit|asset|assets|asset-upload|asset-edit|workspace-index|workspace-read|workspace-put|workspace-upload|workspace-history|workspace-run|workspace-check|pair)"))
            return error(400,"Invalid sync endpoint.");
        byte[] input=body.getBytes(StandardCharsets.UTF_8);
        if(input.length>LIMIT)return error(413,"Sync request is too large.");
        Peer peer=new Peer(host,code.substring(0,43));
        SSLContext context=SSLContext.getInstance("TLS");
        context.init(null,new TrustManager[]{peer},null);
        URL url=new URL("https",host,local?(studioLAN?18443:8787):443,path);
        HttpsURLConnection connection=(HttpsURLConnection)url.openConnection(Proxy.NO_PROXY);
        try{
            if(local){
                connection.setSSLSocketFactory(context.getSocketFactory());
                connection.setHostnameVerifier(peer);
            }else{
                connection.setRequestProperty("CF-Access-Client-Id",client);
                connection.setRequestProperty("CF-Access-Client-Secret",secret);
            }
            connection.setConnectTimeout(6000);
            connection.setReadTimeout(15000);
            connection.setUseCaches(false);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestMethod("POST");
            connection.setDoOutput(true);
            connection.setFixedLengthStreamingMode(input.length);
            connection.setRequestProperty("Content-Type","application/json");
            connection.setRequestProperty("Accept-Encoding","identity");
            connection.setRequestProperty("Authorization","Bearer "+code.substring(44));
            try(OutputStream out=connection.getOutputStream()){out.write(input);}
            int status=connection.getResponseCode();
            if(status>=300&&status<400)return error(502,"The sync server attempted a redirect.");
            if(status==401)return error(401,"Pair again using the current Docker code.");
            if(connection.getContentLengthLong()>LIMIT)return error(413,"Sync response is too large.");
            try(InputStream in=status>=400?connection.getErrorStream():connection.getInputStream()){
                if(in==null)return error(status>=400?status:502,"Missing sync response.");
                ByteArrayOutputStream data=new ByteArrayOutputStream();
                byte[] bytes=new byte[8192];
                for(int count;(count=in.read(bytes))!=-1;){
                    if(data.size()+count>LIMIT)return error(413,"Sync response is too large.");
                    data.write(bytes,0,count);
                }
                return new Reply(status,data.toByteArray());
            }
        }finally{connection.disconnect();}
    }

    // Called on a single worker. An unsuccessful pairing cannot replace an existing link.
    static Reply execute(Store store,String action,String path,String body){
        try{
            if("unlink".equals(action)){
                if(!store.forget())return error(500,"Could not remove the saved pairing.");
                return status("","");
            }
            if("pair".equals(action)){
                String host=path.trim(),code=body.trim();
                String client="",secret="";
                boolean studioLAN=code.startsWith("TC2:");
                boolean invite=studioLAN||code.startsWith("TC1:");
                if(invite){
                    String[] parts=code.split(":",-1);
                    if(parts.length!=3||code.length()>1200)return error(400,"Paste the complete Android code.");
                    String[] fields=new String(Base64.getDecoder().decode(parts[2]),StandardCharsets.UTF_8).split(":",-1);
                    host=parts[1];
                    if(studioLAN){
                        if(fields.length!=1||!isPrivate(host))return error(400,"Invalid LAN code.");
                    }else{
                        if(fields.length!=3||!tunnel(host,fields[1],fields[2]))return error(400,"Invalid tunnel code.");
                        client=fields[1];secret=fields[2];
                    }
                    code=fields[0];
                }else if(!isPrivate(host)){
                    if(!body.startsWith("{"))return error(400,"Enter a private IPv4 address or the HTTPS tunnel hostname.");
                    JSONObject auth=new JSONObject(body);
                    code=auth.getString("code");
                    client=auth.getString("clientId");
                    secret=auth.getString("secret");
                    if(!tunnel(host,client,secret))return error(400,"Check the hostname and Cloudflare Access service credentials.");
                }
                if(!isCode(code))return error(400,"Paste the complete pairing code from Docker.");
                Reply check=post(host,code,invite?"/library/pair":INDEX,"{}",client,secret,studioLAN);
                if(check.code!=200)return check;
                JSONObject result=new JSONObject(new String(check.body,StandardCharsets.UTF_8));
                String hub=result.getString("hub");
                if(invite){
                    code=code.substring(0,44)+result.getString("device");
                    if(!isCode(code))return error(502,"Invalid device credential.");
                }
                if(!hub.matches(HUB))return error(502,"Invalid library ID.");
                if(!store.save(host+":"+code+":"+hub+(studioLAN?":lan":client.isEmpty()?"":":"+client+":"+secret)))return error(500,"Could not save the pairing on this phone.");
                return status(host,hub);
            }
            String saved=store.load();
            if("".equals(saved))return "status".equals(action)?status("",""):error(401,"Pair with Docker first.");
            String[] fields=saved==null?new String[0]:saved.split(":",-1);
            // Legacy three-field links still use the separate 8787 listener.
            boolean studioLAN=fields.length==4&&"lan".equals(fields[3]);
            if(!(((fields.length==3||studioLAN)&&isPrivate(fields[0]))||(fields.length==5&&tunnel(fields[0],fields[3],fields[4])))||!isCode(fields[1])||!fields[2].matches(HUB))
                return error(500,"Cannot read the saved pairing. Unlink and pair again.");
            if("status".equals(action))return status(fields[0],fields[2]);
            if("post".equals(action)&&"/library/workspace-run".equals(path)){
                if(!fields[2].equals(new JSONObject(body).optString("hub")))return error(409,"Device link changed.");
            }
            if("post".equals(action)&&!"/library/pair".equals(path))return post(fields[0],fields[1],path,body,fields.length==5?fields[3]:"",fields.length==5?fields[4]:"",studioLAN);
            return error(400,"Unknown library action.");
        }catch(SSLException e){
            return error(502,"Could not verify this Docker server. Check its address and pairing code.");
        }catch(IOException e){
            return error(503,"Cannot reach Docker. Check Wi-Fi, the tunnel hostname or the LAN sync port.");
        }catch(Exception e){
            return error(502,"Could not complete library sync.");
        }
    }
}
