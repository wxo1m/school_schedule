package io.github.wxo1m.padtime

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import io.github.wxo1m.padtime.core.Config
import io.github.wxo1m.padtime.core.Repo

/** 학생 화면(웹사이트)을 그대로 보여 주고, 알림은 앱이 직접 띄웁니다. */
class MainActivity : Activity() {
    private lateinit var web: WebView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        web = WebView(this)
        setContentView(web)
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.settings.userAgentString = web.settings.userAgentString + " PadTimeApp/1"
        web.addJavascriptInterface(Bridge(), "PadTimeApp")
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url
                if (url.host == "wxo1m.github.io" && (url.path ?: "").startsWith("/school_schedule")) return false
                runCatching { startActivity(Intent(Intent.ACTION_VIEW, url)) }
                return true
            }
        }
        if (savedInstanceState == null) web.loadUrl(Config.SITE_URL) else web.restoreState(savedInstanceState)

        Notifier.ensureChannel(this)
        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        }
        SyncWorker.schedule(this)
        SyncWorker.runNow(this)
    }

    override fun onResume() {
        super.onResume()
        SyncWorker.runNow(this)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (web.canGoBack()) web.goBack() else super.onBackPressed()
    }

    /** 웹 화면에서 window.PadTimeApp 으로 부릅니다. */
    inner class Bridge {
        @JavascriptInterface
        fun setClass(grade: Int, classNo: Int) {
            Repo(this@MainActivity).setClass(grade, classNo)
            SyncWorker.runNow(this@MainActivity)
        }

        @JavascriptInterface
        fun notificationsAllowed(): Boolean =
            Build.VERSION.SDK_INT < 33 ||
                checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

        @JavascriptInterface
        fun openNotificationSettings() {
            runOnUiThread {
                val intent = Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, packageName)
                runCatching { startActivity(intent) }
            }
        }
    }
}
