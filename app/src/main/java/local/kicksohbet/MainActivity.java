package local.kicksohbet;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URLDecoder;
import java.util.HashMap;

/**
 * Uygulamanın tek ekranı. İçinde bir WebView (gömülü tarayıcı) var.
 *
 * Püf nokta: chat.html/css/js dosyalarını "https://kick.com/__sohbet/" adresiymiş gibi sunuyoruz.
 * Böylece sayfamız Kick'in kendi sitesi gibi davranır: istekler kick.com kaynağından çıkar,
 * Kick'in sohbet sunucusu bağlantıyı kabul eder ve giriş çerezleri de geçerli olur.
 */
public class MainActivity extends Activity {

    static final String SOHBET = "https://kick.com/__sohbet/";   // sahte adres ön eki
    static final String ANA_SAYFA = SOHBET + "chat.html";

    WebView web;
    boolean girisModu = false;           // true: gerçek kick.com açık (giriş yapmak için)
    volatile boolean sohbetSayfasi = true; // şu an bizim sayfamız mı açık? (güvenlik kontrolü)

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle kayit) {
        super.onCreate(kayit);
        getWindow().setStatusBarColor(0xFF0E0E10);
        getWindow().setNavigationBarColor(0xFF0E0E10);

        web = new WebView(this);
        web.setBackgroundColor(0xFF0E0E10);
        setContentView(web);

        WebSettings ayar = web.getSettings();
        ayar.setJavaScriptEnabled(true);
        ayar.setDomStorageEnabled(true);   // localStorage (kanal adı hatırlama) için
        // "; wv" WebView olduğunu belli eder; kaldırınca normal Chrome gibi görünür
        ayar.setUserAgentString(ayar.getUserAgentString().replace("; wv", ""));

        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);

        web.addJavascriptInterface(new Kopru(), "Android");   // chat.js'te "Android.xxx()" olarak görünür
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            // Her istekte çalışır: adres bizim sahte adresse dosyayı assets klasöründen ver
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest istek) {
                return dosyaVer(istek.getUrl().toString());
            }

            // Bir linke tıklanınca: sohbet sayfası değilse telefonun tarayıcısında aç
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest istek) {
                String url = istek.getUrl().toString();
                if (url.startsWith(SOHBET) || girisModu) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                } catch (Exception e) { /* açacak uygulama yoksa sessizce geç */ }
                return true;
            }

            @Override
            public void onPageStarted(WebView v, String url, android.graphics.Bitmap ikon) {
                sohbetSayfasi = url.startsWith(SOHBET);
            }
        });

        web.loadUrl(ANA_SAYFA);
    }

    /** assets klasöründeki üç dosyadan birini WebView'a verir. */
    WebResourceResponse dosyaVer(String url) {
        if (!url.startsWith(SOHBET)) return null;   // bizim değil, normal yüklensin
        String ad = url.substring(SOHBET.length());
        int soru = ad.indexOf('?');
        if (soru >= 0) ad = ad.substring(0, soru);
        if (ad.isEmpty()) ad = "chat.html";

        String tur;
        switch (ad) {   // yalnızca bu üç dosyaya izin var
            case "chat.html": tur = "text/html"; break;
            case "chat.css":  tur = "text/css"; break;
            case "chat.js":   tur = "application/javascript"; break;
            default: return bulunamadi();
        }
        try {
            InputStream akis = getAssets().open(ad);
            return new WebResourceResponse(tur, "utf-8", akis);
        } catch (IOException e) {
            return bulunamadi();
        }
    }

    WebResourceResponse bulunamadi() {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found",
                new HashMap<String, String>(), new ByteArrayInputStream(new byte[0]));
    }

    /** chat.js'in çağırabildiği iki fonksiyon. */
    class Kopru {
        /** Kick oturum çerezini verir (yazmak ve ban için). Yalnızca kendi sayfamızda çalışır. */
        @JavascriptInterface
        public String sessionToken() {
            if (!sohbetSayfasi) return "";
            String cerezler = CookieManager.getInstance().getCookie("https://kick.com");
            if (cerezler == null) return "";
            for (String parca : cerezler.split(";")) {
                parca = parca.trim();
                if (parca.startsWith("session_token=")) {
                    try {
                        return URLDecoder.decode(parca.substring("session_token=".length()), "UTF-8");
                    } catch (Exception e) {
                        return "";
                    }
                }
            }
            return "";
        }

        /** Gerçek kick.com'u açar; kullanıcı giriş yapar, Geri tuşuyla döner. */
        @JavascriptInterface
        public void login() {
            runOnUiThread(() -> {
                girisModu = true;
                web.loadUrl("https://kick.com/");
            });
        }
    }

    @Override
    public void onBackPressed() {
        if (girisModu) {            // giriş sayfasındaysak sohbete dön
            girisModu = false;
            web.loadUrl(ANA_SAYFA);
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();   // giriş çerezi diske yazılsın
    }
}
