package studio.takechain.queue;

public final class QueueRunTest {
 private static void check(boolean v){if(!v)throw new AssertionError();}
 public static void main(String[] args){
  String a="00000000-0000-4000-8000-000000000000",b="22222222-0000-4000-8000-000000000000";
  check(QueueRun.recent(3600000,11,11,false));
  check(!QueueRun.recent(3600000,11,11,true));
  check(!QueueRun.recent(1,12,11,false));
  check(!QueueRun.recent(-1,11,11,false));
  check(!QueueRun.recent(6L*3600000,11,11,false));
  QueueRun run=new QueueRun();
  check(!run.redeliver(null)&&!run.redeliver("bad")&&!run.rendererLost());
  check(run.begin(a)&&!run.begin(b)&&!run.redeliver(b)&&!run.finish(b));
  check(run.claim().isEmpty()&&!run.expireUnclaimed());
  check(run.rendererLost()&&run.claim().equals(a)&&run.claim().isEmpty());
  check(run.finish(a)&&!run.active());
  QueueRun restarted=new QueueRun();
  check(restarted.redeliver(a)&&restarted.claim().equals(a)&&restarted.claim().isEmpty());
  check(!restarted.expireUnclaimed()&&restarted.finish(a));
  check(restarted.redeliver(b)&&restarted.expireUnclaimed()&&!restarted.active());
  System.out.println("PASS · single service owner, one-shot recovery, stale events and startup expiry");
 }
}
