package com.somniel.pheme.preview;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;
@RunWith(AndroidJUnit4.class)
public class OfflineAppTest {
 @Test public void performsAppActionFromPackagedAssets() throws Exception {
  try(ActivityScenario<MainActivity> scenario=ActivityScenario.launch(MainActivity.class)){
   String script="(() => { const b=document.querySelector('#pheme-select-all'); if(!b)return false; if(!window.apkAll){b.click();window.apkAll=true} return !!document.querySelector('.pheme-story-card'); })()";
   for(int i=0;i<40;i++){
    CountDownLatch done=new CountDownLatch(1);
    AtomicReference<String> result=new AtomicReference<>();
    scenario.onActivity(a->a.content.evaluateJavascript(script,value->{result.set(value);done.countDown();}));
    if(done.await(2,TimeUnit.SECONDS)&&"true".equals(result.get()))return;
    Thread.sleep(500);
   }
   fail("Packaged app action did not pass");
  }
 }
}
