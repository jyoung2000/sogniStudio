package studio.takechain.queue;

/** Coordinates the Android service thread and WebView bridge. Only an OS
 * service redelivery or renderer replacement can authorize automatic resume. */
final class QueueRun {
 private String token;
 private boolean pending;
 synchronized boolean active(){return token!=null;}
 synchronized boolean matches(String id){return token!=null&&token.equals(id);}
 synchronized boolean begin(String id){
  if(active()||id==null||!id.matches("[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}"))return false;
  token=id;
  return true;
 }
 synchronized boolean redeliver(String id){
  if(!begin(id))return false;
  pending=true;
  return true;
 }
 synchronized boolean rendererLost(){return pending=active();}
 synchronized String claim(){
  if(!pending)return "";
  pending=false;
  return token;
 }
 synchronized boolean expireUnclaimed(){
  if(!pending)return false;
  clear();
  return true;
 }
 synchronized void clear(){token=null;pending=false;}
 synchronized boolean finish(String id){
  if(!matches(id))return false;
  clear();
  return true;
 }
}
