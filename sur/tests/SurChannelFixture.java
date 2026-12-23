package com.somniel.pheme;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.security.KeyFactory;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;
import java.nio.charset.StandardCharsets;
public final class SurChannelFixture {
  static void require(boolean b,String why){if(!b)throw new AssertionError(why);}
  public static void main(String[] args)throws Exception{
    SurChannel legacy=SurChannel.select(false,"");
    require(legacy.enabled&&legacy.manifestUrl.equals("https://marcusdhaynes.github.io/Pheme/sur/stable.json")&&legacy.keyId.equals("somniel-sur-2026-1")&&legacy.stateName.equals("sur")&&legacy.storageName.equals("sur"),"legacy behavior changed");
    for(String bad:new String[]{"","invalid",SurChannel.LEGACY_PIN}){
      SurChannel c=SurChannel.select(true,bad);
      require(!c.enabled&&c.pin.isEmpty()&&c.stateName.equals("sur-v2")&&c.storageName.equals("sur-v2"),"invalid v2 pin fell back to legacy");
    }
    KeyPairGenerator generator=KeyPairGenerator.getInstance("EC");generator.initialize(new ECGenParameterSpec("secp256r1"));var key=generator.generateKeyPair();
    String pin=Base64.getEncoder().encodeToString(key.getPublic().getEncoded());
    SurChannel v2=SurChannel.select(true,pin);
    require(v2.enabled&&v2.keyId.equals("pheme-sur-2026-1")&&v2.manifestUrl.equals("https://marcusdhaynes.github.io/Pheme/sur-v2/stable.json")&&v2.storageName.equals("sur-v2")&&!v2.stateName.equals(legacy.stateName),"v2 selection failed");
    var bytes="disposable PHEME fixture".getBytes(StandardCharsets.UTF_8);
    Signature signer=Signature.getInstance("SHA256withECDSA");signer.initSign(key.getPrivate());signer.update(bytes);byte[] sig=signer.sign();
    Signature verifier=Signature.getInstance("SHA256withECDSA");verifier.initVerify(KeyFactory.getInstance("EC").generatePublic(new X509EncodedKeySpec(Base64.getDecoder().decode(v2.pin))));verifier.update(bytes);require(verifier.verify(sig),"app-specific fixture rejected");
    verifier.initVerify(KeyFactory.getInstance("EC").generatePublic(new X509EncodedKeySpec(Base64.getDecoder().decode(legacy.pin))));verifier.update(bytes);require(!verifier.verify(sig),"legacy pin accepted v2 fixture");
    generator.initialize(new ECGenParameterSpec("secp384r1"));String wrong=Base64.getEncoder().encodeToString(generator.generateKeyPair().getPublic().getEncoded());
    require(!SurChannel.select(true,wrong).enabled,"P-384 accepted");
    System.out.println("PASS legacy unchanged, disabled invalid v2, strict P256 disposable app pin, separated namespace and cross-signature rejection");
  }
}

