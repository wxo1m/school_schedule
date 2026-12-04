plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}
val buildNumber = (System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt()
android {
    namespace = "io.github.wxo1m.padtime"
    compileSdk = 35
    defaultConfig {
        applicationId = "io.github.wxo1m.padtime"
        minSdk = 26
        targetSdk = 34
        versionCode = buildNumber
        versionName = "1.0.$buildNumber"
    }
    signingConfigs {
        // 학교 내부 배포(직접 설치)용 서명 키. Play 스토어용이 아닙니다.
        create("release") {
            storeFile = rootProject.file("signing/padtime.jks")
            storePassword = "padtime-sign"
            keyAlias = "padtime"
            keyPassword = "padtime-sign"
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("release")
        }
    }
    lint { checkReleaseBuilds = false; abortOnError = false }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }
dependencies {
    implementation(project(":core"))
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.work:work-runtime-ktx:2.9.1")
}
