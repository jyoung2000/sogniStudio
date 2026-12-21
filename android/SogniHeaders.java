package studio.takechain.queue;

import java.io.IOException;
import java.net.HttpURLConnection;
import java.util.regex.Pattern;

/** Headers for first-party REST calls from the trusted Android WebView. */
final class SogniHeaders {
 private SogniHeaders(){}
 private static final Pattern WORKFLOW_WRITE = Pattern.compile(
  "/v1/creative-agent/workflows(?:/[A-Za-z0-9_-]+/(?:confirm-cost|resume))?");
 private static final Pattern REQUEST_KEY = Pattern.compile("[A-Za-z0-9._:-]{1,128}");

 static void apply(HttpURLConnection connection,String key,String requestKey)throws IOException{
  // The URL retains its query string. Match only the path for paginated reads.
  String path=connection.getURL().getPath();
  if(requestKey!=null){
   // Never drop a workflow key on a rejected request or substitute a new one.
   if(!"POST".equals(connection.getRequestMethod())||!WORKFLOW_WRITE.matcher(path).matches()
       ||!REQUEST_KEY.matcher(requestKey).matches())throw new IOException("Invalid workflow request key.");
   connection.setRequestProperty("Idempotency-Key",requestKey);
  }
  if(key.isEmpty())return;
  if(path.equals("/v2/account/me")||path.equals("/v4/account/balance")
      ||path.equals("/v1/subscriptions/status")||path.equals("/v1/chat/completions")
      ||path.startsWith("/v1/creative-agent/")||path.equals("/v1/models")){
   connection.setRequestProperty("Authorization","Bearer "+key);
  }else{
   connection.setRequestProperty("api-key",key);
  }
 }
}
