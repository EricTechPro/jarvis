pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "nexus-companion"

include(
    ":core:protocol",
    ":core:crypto",
    ":core:network",
    ":core:store",
    ":core:capabilities",
    ":app-phone",
    ":app-tv",
)
