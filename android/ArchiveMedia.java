package studio.takechain.queue;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import javax.net.ssl.*;

/** Validate opaque media URLs without persisting them or rebuilding their signature. */
final class ArchiveMedia {
    private ArchiveMedia(){}
    static boolean publicAddress(InetAddress address){
        if(address==null||address.isAnyLocalAddress()||address.isLoopbackAddress()||address.isLinkLocalAddress()
            ||address.isSiteLocalAddress()||address.isMulticastAddress())return false;
        byte[] b=address.getAddress();
        int first=b[0]&255, second=b[1]&255;
        if(b.length==4){
            return first>0&&first<224&&first!=127&&first!=10&&
                !(first==100&&second>=64&&second<=127)&&
                !(first==169&&second==254)&&!(first==172&&second>=16&&second<=31)&&
                !(first==192&&(second==168||second==0||second==88))&&
                !(first==198&&(second==18||second==19||second==51))&&
                !(first==203&&second==0&&b[2]==113);
        }
        // Globally routed IPv6 only, excluding transition and documentation space.
        return b.length==16&&(first&224)==32&&!(first==32&&second==2)&&
            !(first==32&&second==1&&((b[2]&255)<2||((b[2]&255)==13&&(b[3]&255)==184)));
    }
    private static void check(InetAddress address)throws IOException{
        if(!publicAddress(address))throw new IOException();
    }
    static URL https(String raw)throws IOException{
        if(raw==null||raw.length()>16384)throw new IOException();
        URI u;
        try{u=new URI(raw);}catch(URISyntaxException e){throw new IOException();}
        String host=u.getHost();
        if(!"https".equalsIgnoreCase(u.getScheme())||host==null||host.length()>253||
            !host.matches("[a-zA-Z0-9.-]+[.][a-zA-Z]{2,63}")||host.contains("..")||
            u.getRawUserInfo()!=null||u.getRawFragment()!=null||(u.getPort()!=-1&&u.getPort()!=443)||
            !u.getRawAuthority().equalsIgnoreCase(host+(u.getPort()==443?":443":"")))throw new IOException();
        return u.toURL();
    }
    static HttpsURLConnection download(String raw)throws IOException{
        URL url=https(raw);
        for(InetAddress address:InetAddress.getAllByName(url.getHost()))check(address);
        HttpsURLConnection h=(HttpsURLConnection)url.openConnection(Proxy.NO_PROXY);
        h.setSSLSocketFactory(new PublicTls(h.getSSLSocketFactory()));
        return h;
    }
    // Check the actual connected peer too, including after a DNS change. Use
    // platform TLS and hostname validation unchanged. Never follow redirects.
    private static final class PublicTls extends SSLSocketFactory {
        final SSLSocketFactory delegate;
        PublicTls(SSLSocketFactory original){delegate=original;}
        private Socket verified(Socket socket)throws IOException{
            if(!publicAddress(socket.getInetAddress())){socket.close();throw new IOException();}
            return socket;
        }
        public String[] getDefaultCipherSuites(){return delegate.getDefaultCipherSuites();}
        public String[] getSupportedCipherSuites(){return delegate.getSupportedCipherSuites();}
        public Socket createSocket(Socket socket,String host,int port,boolean close)throws IOException{
            verified(socket);return delegate.createSocket(socket,host,port,close);
        }
        public Socket createSocket(String host,int port)throws IOException{return verified(delegate.createSocket(host,port));}
        public Socket createSocket(InetAddress host,int port)throws IOException{check(host);return delegate.createSocket(host,port);}
        public Socket createSocket(String host,int port,InetAddress local,int lport)throws IOException{
            return verified(delegate.createSocket(host,port,local,lport));
        }
        public Socket createSocket(InetAddress host,int port,InetAddress local,int lport)throws IOException{
            check(host);return delegate.createSocket(host,port,local,lport);
        }
    }
    static String sniff(byte[] b,int n,String declared,String expected)throws IOException{
        if(n<16)throw new IOException();
        String s=new String(b,0,n,StandardCharsets.ISO_8859_1);
        String mime;
        if("audio".equals(expected)){
            if(s.startsWith("RIFF")&&s.startsWith("WAVE",8))mime="audio/wav";
            else if(s.startsWith("fLaC"))mime="audio/flac";
            else if(s.startsWith("ID3")||((b[0]&255)==255&&(b[1]&224)==224))mime="audio/mpeg";
            else if(s.startsWith("ftyp",4)&&s.substring(8,12).matches("iso[a-z0-9]|mp4[12]|M4A |M4B "))mime="audio/mp4";
            else throw new IOException();
        }else if((b[0]&255)==255&&(b[1]&255)==216&&(b[2]&255)==255)mime="image/jpeg";
        else if(s.startsWith("\u0089PNG\r\n\032\n")&&s.startsWith("IHDR",12))mime="image/png";
        else if(s.startsWith("GIF89a")||s.startsWith("GIF87a"))mime="image/gif";
        else if(s.startsWith("RIFF")&&s.startsWith("WEBPVP8",8))mime="image/webp";
        else if(s.startsWith("ftyp",4)){
            String brand=s.substring(8,12);
            if(brand.matches("avif|avis"))mime="image/avif";
            else if(brand.equals("qt  "))mime="video/quicktime";
            else if(brand.matches("iso[a-z0-9]|mp4[12]|avc1|dash|M4V |MSNV|f4v |cmfc"))mime="video/mp4";
            else throw new IOException();
        }else if((b[0]&255)==26&&(b[1]&255)==69&&(b[2]&255)==223&&(b[3]&255)==163&&s.contains("webm"))mime="video/webm";
        else throw new IOException();
        if(declared!=null){
            String type=declared.split(";",2)[0].trim().toLowerCase(Locale.ROOT);
            if(type.equals("image/jpg"))type="image/jpeg";
            if(type.matches("audio/(x-wav|wave)"))type="audio/wav";
            if(type.matches("audio/(x-m4a|m4a)"))type="audio/mp4";
            if(type.equals("audio/mp3"))type="audio/mpeg";
            if(!type.equals(mime)&&!type.equals("application/octet-stream")&&!type.equals("binary/octet-stream"))throw new IOException();
        }
        if(!expected.isEmpty()&&!mime.startsWith(expected+"/"))throw new IOException();
        return mime;
    }
}
