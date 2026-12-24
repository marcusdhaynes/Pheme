package com.somniel.pheme.preview;

import java.security.KeyFactory;
import java.security.AlgorithmParameters;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECParameterSpec;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;

/** Immutable SUR channel selection. Official factory builds are disabled by default.
 * An explicitly selected invalid v2 pin disables its remote updater; it
 * never falls back to the legacy shared key, feed, or slot storage.
 */
public final class SurChannel {
  public static final String LEGACY_PIN="MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEA0fCB3qZud+CflzAu+VH17+TOp1UrrFOyNGmkoZ/ItM9VtG+VlQ0r2mcIgtsjUJslwfSAM+UXjkCVZmDCjR/wA==";
  public static final String METABOLIC_PIN="MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEXV8TJ1SgOPkgouYQIo69wVa5W88suuSOtl/JAbCqVMMJ3yrAzGnSF+K/ZuZAk4fWzHRdHD63zQ/jhatnwZpb+Q==";
  public final String manifestUrl, keyId, pin, stateName, storageName;
  public final boolean enabled;
  private SurChannel(boolean enabled, String url, String id, String pin, String state, String storage){
    this.enabled=enabled;this.manifestUrl=url;this.keyId=id;this.pin=pin;this.stateName=state;this.storageName=storage;
  }
  public static SurChannel select(boolean v2, String configuredPublicPin){return select(v2,configuredPublicPin,"");}
  public static SurChannel select(boolean v2, String configuredPublicPin,String reviewedOtherPins){
    if(!v2)return new SurChannel(false,"https://marcusdhaynes.github.io/Pheme/sur-v2/stable.json","pheme-sur-2026-1","","sur-v2","sur-v2");
    final boolean valid=appSpecificP256(configuredPublicPin)&&!METABOLIC_PIN.equals(configuredPublicPin)&&validOtherPins(reviewedOtherPins,configuredPublicPin);
    return new SurChannel(valid,"https://marcusdhaynes.github.io/Pheme/sur-v2/stable.json","pheme-sur-2026-1",valid?configuredPublicPin:"","sur-v2","sur-v2");
  }
  static boolean validOtherPins(String registry,String candidate){
    if(registry==null)return false;
    if(registry.isEmpty())return true;
    String[] pins=registry.split(",",-1);if(pins.length>128)return false;
    for(String p:pins)if(p.equals(candidate)||!canonicalP256(p))return false;
    return true;
  }
  static boolean appSpecificP256(String pin){return !LEGACY_PIN.equals(pin)&&!METABOLIC_PIN.equals(pin)&&canonicalP256(pin);}
  static boolean canonicalP256(String pin){
    try{
      if(pin==null)return false;
      byte[] der=Base64.getDecoder().decode(pin);
      if(der.length!=91||!Base64.getEncoder().encodeToString(der).equals(pin))return false;
      ECPublicKey key=(ECPublicKey)KeyFactory.getInstance("EC").generatePublic(new X509EncodedKeySpec(der));
      AlgorithmParameters params=AlgorithmParameters.getInstance("EC");
      params.init(new ECGenParameterSpec("secp256r1"));
      ECParameterSpec expected=params.getParameterSpec(ECParameterSpec.class),actual=key.getParams();
      return actual.getCurve().equals(expected.getCurve())&&actual.getGenerator().equals(expected.getGenerator())&&actual.getOrder().equals(expected.getOrder())&&actual.getCofactor()==expected.getCofactor();
    }catch(Exception e){return false;}
  }
}

