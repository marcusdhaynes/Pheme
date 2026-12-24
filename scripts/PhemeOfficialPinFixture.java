package com.somniel.pheme.preview;
import java.security.*;
import java.security.spec.ECGenParameterSpec;
import java.util.Base64;
public final class PhemeOfficialPinFixture{
 static String pin()throws Exception{KeyPairGenerator g=KeyPairGenerator.getInstance("EC");g.initialize(new ECGenParameterSpec("secp256r1"));return Base64.getEncoder().encodeToString(g.generateKeyPair().getPublic().getEncoded());}
 static void req(boolean value){if(!value)throw new AssertionError("unexpected channel selection");}
 public static void main(String[]args)throws Exception{
  String pheme=pin(),other=pin();
  req(!SurChannel.select(false,pheme,"").enabled);
  req(!SurChannel.select(true,SurChannel.LEGACY_PIN,"").enabled);
  req(!SurChannel.select(true,SurChannel.METABOLIC_PIN,"").enabled);
  req(!SurChannel.select(true,other,other).enabled);
  req(!SurChannel.select(true,pheme,"invalid").enabled);
  req(SurChannel.select(true,pheme,other).enabled);
  req(SurChannel.select(true,pheme,SurChannel.LEGACY_PIN+","+SurChannel.METABOLIC_PIN+","+other).enabled);
  System.out.println("PASS native factory disabled and PHEME v2 refuses shared/live MeTABolic or any supplied reviewed other-app public pin.");
 }
}
