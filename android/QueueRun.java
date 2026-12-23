package studio.takechain.queue;

/** Only one service owner may resume a checkpoint. */
final class QueueRun {
 static boolean recent(long age,int boot,int savedBoot,boolean stopped){
  return !stopped&&boot>=0&&boot==savedBoot&&age>=0&&age<6L*3600000;
 }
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
