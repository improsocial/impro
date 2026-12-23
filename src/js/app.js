import homeView from "/js/views/home.view.js";

const lazyView = (loader) => () => loader().then((m) => m.default);
import { DataLayer } from "/js/dataLayer/dataLayer.js";
import { DraftMediaStore } from "/js/drafts.js";
import { PreferencesProvider } from "/js/dataLayer/preferencesProvider.js";
import { LabelerDefsProvider } from "/js/dataLayer/labelerDefsProvider.js";
import { IdentityResolver, HandleNotFoundError } from "/js/atproto.js";
import { Router } from "/js/router.js";
import { scrollLocks } from "/js/scrollLocks.js";
import { installIOSFixedLayerResync } from "/js/iosFixedLayerResync.js";
import { closeWithAnimation } from "/js/dialogHelpers.js";
import { Api } from "/js/api.js";
import { createAuth } from "/js/auth.js";
import { NotificationServiceManager } from "/js/notificationServiceManager.js";
import { PostComposerService } from "/js/postComposerService.js";
import { NewChatService } from "/js/newChatService.js";
import { AccountSwitcherService } from "/js/accountSwitcherService.js";
import { ReportService } from "/js/reportService.js";
import { GroupChatLinkService } from "/js/groupChatLinkService.js";
import { LiveStatusService } from "/js/liveStatusService.js";
import { ProfileHoverCardService } from "/js/profileHoverCardService.js";
import { InteractionHandlers } from "/js/interactionHandlers.js";
import { getStoredAuthKeys, logAuthEvent } from "/js/errorLogs.js";
import { effect, untrack } from "/js/signals.js";
import { NOTIFICATIONS_PAGE_SIZE } from "/js/config.js";
import { isInAppLinkHostname } from "/js/dataHelpers.js";
import { linkToProfile } from "/js/navigation.js";
import { setUpIdentityPrecaching } from "/js/identityPrecaching.js";
import {
  getAppViewConfig,
  handleAppViewResetQueryParam,
} from "/js/appViewConfig.js";
import {
  PluginService,
  PLUGIN_PREVIEW_QUERY_PARAM,
} from "/js/plugins/pluginService.js";
import { HiddenFeedItemsStore } from "/js/dataLayer/hiddenFeedItemsStore.js";
import { Constellation } from "/js/constellation.js";
import { MainLayout } from "/js/mainLayout.js";

export async function main() {
  handleAppViewResetQueryParam();

  const identityResolver = new IdentityResolver();
  const auth = createAuth({ identityResolver });

  await auth.handleForceLogoutParam();
  await auth.ensureCurrentScopes();

  const session = await auth.getSession();
  logAuthEvent("boot", {
    did: session?.did ?? null,
    storedAuthKeys: getStoredAuthKeys(),
  });
  // Helper for SPA analytics
  if (session && window.env.reportLoads) {
    fetch("/loaded.txt", { cache: "no-store" }).catch(() => {});
  }
  const appViewConfig = getAppViewConfig();
  const searchPostsV2Enabled = await auth.hasScope(
    "rpc:app.bsky.feed.searchPostsV2",
  );

  function createApi(opts = {}) {
    return new Api(session ?? null, {
      onTokenRefreshError: (did) => auth.logout(did),
      bskyAppViewServiceDid: appViewConfig.appViewServiceDid,
      chatAppViewServiceDid: appViewConfig.chatServiceDid,
      searchPostsV2Enabled,
      ...opts,
    });
  }

  // Create separate api with no getLabelerDids callback for managing preferences
  // and labeler definitions
  const preferencesApi = createApi();
  const preferencesProvider = new PreferencesProvider(preferencesApi);
  const labelerDefsProvider = new LabelerDefsProvider(
    preferencesApi,
    preferencesProvider,
  );

  const api = createApi({
    getLabelerDids: async () => {
      const preferences = await preferencesProvider.requirePreferences();
      return preferences.getLabelerDids();
    },
    waitForLabelerDefs: () => labelerDefsProvider.requireLabelerDefs(),
  });

  const draftMediaStore = new DraftMediaStore();
  const hiddenFeedItemsStore = new HiddenFeedItemsStore();
  const constellation = new Constellation();
  const dataLayer = new DataLayer(
    api,
    preferencesProvider,
    labelerDefsProvider,
    identityResolver,
    draftMediaStore,
    hiddenFeedItemsStore,
    constellation,
  );
  const router = new Router();
  const pluginService = new PluginService(
    preferencesProvider,
    session,
    dataLayer,
    hiddenFeedItemsStore,
    router,
    constellation,
    identityResolver,
  );
  const notificationServiceManager = new NotificationServiceManager({
    session,
    api,
    auth,
    router,
  });
  const {
    notificationService,
    chatNotificationService,
    desktopNotificationService,
    pushNotificationService,
  } = notificationServiceManager;

  const postComposerService = session
    ? new PostComposerService(dataLayer, identityResolver, pluginService)
    : null;
  const newChatService = session ? new NewChatService(dataLayer) : null;
  const accountSwitcherService = session
    ? new AccountSwitcherService(dataLayer, auth, pushNotificationService)
    : null;
  const reportService = session ? new ReportService(dataLayer) : null;
  const groupChatLinkService = new GroupChatLinkService(dataLayer, router);
  const liveStatusService = new LiveStatusService(dataLayer);
  const interactionHandlers = new InteractionHandlers({
    session,
    dataLayer,
    postComposerService,
    reportService,
    pluginService,
  });
  const profileHoverCardService = new ProfileHoverCardService(
    dataLayer,
    interactionHandlers,
  );
  pluginService.setRenderContext({
    isAuthenticated: !!session,
    dataLayer,
    pluginService,
    postInteractionHandler: interactionHandlers.postInteractionHandler,
  });

  // Precache author DIDs when data is set in the data store.
  // This will save us from needing to resolve handles when navigating between pages.
  setUpIdentityPrecaching(dataLayer, identityResolver);

  // Preload the current user for layout
  if (session) {
    dataLayer.declarative.ensureCurrentUser().catch((error) => {
      console.warn("Error preloading current user:", error);
    });
  }

  // Preload preferences and labeler definitions
  preferencesProvider.requirePreferences().catch((error) => {
    console.warn("Error preloading preferences:", error);
  });
  labelerDefsProvider.requireLabelerDefs().catch((error) => {
    console.warn("Error preloading labeler definitions:", error);
  });

  pluginService.loadEnabledPlugins().catch((error) => {
    console.error("Error loading plugins", error);
  });

  notificationServiceManager.startAll();

  const context = {
    isAuthenticated: !!session,
    api,
    auth,
    dataLayer,
    identityResolver,
    notificationService,
    chatNotificationService,
    desktopNotificationService,
    pushNotificationService,
    postComposerService,
    newChatService,
    accountSwitcherService,
    reportService,
    groupChatLinkService,
    liveStatusService,
    pluginService,
    interactionHandlers,
    profileHoverCardService,
  };

  const isOwnProfile = (params) => {
    const currentUser = dataLayer.derived.$currentUser.get();
    if (!currentUser) return false;
    return (
      params.handleOrDid == null ||
      params.handleOrDid === currentUser.did ||
      params.handleOrDid === currentUser.handle
    );
  };

  scrollLocks.setContainerProvider(() => router.currentPage);
  // installIOSFixedLayerResync();

  effect(() => {
    document.documentElement.classList.toggle(
      "hide-verification-badges",
      dataLayer.derived.$verificationBadgesHidden.get() === true,
    );
  });

  if (notificationService) {
    effect(() => {
      const numNotifications = notificationService.$numNotifications.get() ?? 0;
      if (numNotifications === 0 || router.currentPath === "/notifications")
        return;
      // When the notifications page is untouched (scrolled to top or not yet
      // visited), preload new notifications.
      if (router.getScrollYForPath("/notifications") > 0) return;
      const { loading: notificationsLoading } = untrack(() =>
        dataLayer.requests.statusStore.$statuses.get("loadNotifications"),
      );
      if (notificationsLoading) return;
      dataLayer.requests.loadNotifications({
        limit: NOTIFICATIONS_PAGE_SIZE,
        reload: true,
      });
    });
  }

  router.addRoute(["/", "/intent/compose"], () => homeView, {
    layoutOptions: { activeNavItem: "home", isNavItemPage: true },
    scrollRestore: "always",
  });
  router.addRoute(
    "/login",
    lazyView(() => import("/js/views/login.view.js")),
    { layout: false },
  );
  router.addRoute(
    "/notifications/activity",
    lazyView(() => import("/js/views/notificationActivity.view.js")),
    {
      layoutOptions: { activeNavItem: "notifications" },
    },
  );
  router.addRoute(
    "/notifications",
    lazyView(() => import("/js/views/notifications.view.js")),
    {
      layoutOptions: { activeNavItem: "notifications", isNavItemPage: true },
      scrollRestore: "always",
    },
  );
  router.addRoute(
    "/messages/inbox",
    lazyView(() => import("/js/views/chatRequests.view.js")),
    {
      layoutOptions: { activeNavItem: "chat" },
    },
  );
  router.addRoute(
    "/messages/:convoId/settings",
    lazyView(() => import("/js/views/groupChatDetails.view.js")),
    {
      layoutOptions: { activeNavItem: "chat" },
    },
  );
  router.addRoute(
    "/messages/:convoId",
    lazyView(() => import("/js/views/chatDetail.view.js")),
    {
      layoutOptions: { activeNavItem: "chat" },
      scrollRestore: "manual",
    },
  );
  router.addRoute(
    "/messages",
    lazyView(() => import("/js/views/chat.view.js")),
    {
      layoutOptions: {
        activeNavItem: "chat",
        isNavItemPage: true,
      },
    },
  );
  router.addRoute(
    "/feeds",
    lazyView(() => import("/js/views/feeds.view.js")),
    {
      layoutOptions: { activeNavItem: "feeds", isNavItemPage: true },
    },
  );
  router.addRoute(
    "/lists",
    lazyView(() => import("/js/views/lists.view.js")),
    {
      layoutOptions: { activeNavItem: "lists", isNavItemPage: true },
    },
  );
  router.addRoute(
    "/bookmarks",
    lazyView(() => import("/js/views/bookmarks.view.js")),
    {
      layoutOptions: { activeNavItem: "bookmarks", isNavItemPage: true },
    },
  );
  router.addRoute(
    "/search",
    lazyView(() => import("/js/views/search.view.js")),
    {
      layoutOptions: { activeNavItem: "search", isNavItemPage: true },
      scrollRestore: "always",
    },
  );
  router.addRoute(
    "/hashtag/:tag",
    lazyView(() => import("/js/views/hashtag.view.js")),
  );
  router.addRoute(
    "/profile/:handleOrDid/feed/:rkey",
    lazyView(() => import("/js/views/feedDetail.view.js")),
  );
  router.addRoute(
    "/profile/:handleOrDid/lists/:rkey",
    lazyView(() => import("/js/views/listDetail.view.js")),
  );
  router.addRoute(
    [
      "/profile/:handleOrDid/starter-pack/:rkey",
      "/starter-pack/:handleOrDid/:rkey",
      "/start/:handleOrDid/:rkey",
    ],
    lazyView(() => import("/js/views/starterPackDetail.view.js")),
  );
  router.addRoute(
    "/profile/:handleOrDid/post/:rkey/likes",
    lazyView(() => import("/js/views/postLikes.view.js")),
  );
  router.addRoute(
    "/profile/:handleOrDid/post/:rkey/quotes",
    lazyView(() => import("/js/views/postQuotes.view.js")),
  );
  router.addRoute(
    "/profile/:handleOrDid/post/:rkey/reposts",
    lazyView(() => import("/js/views/postReposts.view.js")),
  );
  router.addRoute(
    "/profile/:handleOrDid/post/:rkey",
    lazyView(() => import("/js/views/postThread.view.js")),
    {
      scrollRestore: "manual",
    },
  );
  router.addRoute(
    "/profile/:handleOrDid/labeler/liked-by",
    lazyView(() => import("/js/views/labelerLikes.view.js")),
  );
  router.addRoute(
    "/profile/:handleOrDid/known-followers",
    lazyView(() => import("/js/views/profileKnownFollowers.view.js")),
  );
  router.addRoute(
    "/profile/:handleOrDid/followers",
    lazyView(() => import("/js/views/profileFollowers.view.js")),
  );
  router.addRoute(
    "/profile/:handleOrDid/following",
    lazyView(() => import("/js/views/profileFollowing.view.js")),
  );
  router.addRoute(
    "/profile/:handleOrDid",
    lazyView(() => import("/js/views/profile.view.js")),
    {
      layoutOptions: {
        activeNavItem: (params) => (isOwnProfile(params) ? "profile" : null),
        isNavItemPage: (params) => isOwnProfile(params),
      },
    },
  );
  const settingsRouteOptions = {
    layoutOptions: { activeNavItem: "settings" },
  };
  router.addRoute(
    "/settings",
    lazyView(() => import("/js/views/settings.view.js")),
    {
      layoutOptions: { activeNavItem: "settings", isNavItemPage: true },
    },
  );
  router.addRoute(
    "/settings/appearance",
    lazyView(() => import("/js/views/settings/appearanceSettings.view.js")),
    settingsRouteOptions,
  );
  router.addRoute(
    "/settings/content-and-media",
    lazyView(
      () => import("/js/views/settings/contentAndMediaSettings.view.js"),
    ),
    settingsRouteOptions,
  );
  router.addRoute(
    "/settings/notifications",
    lazyView(() => import("/js/views/settings/notificationsSettings.view.js")),
    settingsRouteOptions,
  );
  router.addRoute(
    "/settings/muted-words",
    lazyView(() => import("/js/views/settings/mutedWordsSettings.view.js")),
    settingsRouteOptions,
  );
  router.addRoute(
    "/settings/muted-accounts",
    lazyView(() => import("/js/views/settings/mutedAccountsSettings.view.js")),
    settingsRouteOptions,
  );
  router.addRoute(
    "/settings/blocked-accounts",
    lazyView(
      () => import("/js/views/settings/blockedAccountsSettings.view.js"),
    ),
    settingsRouteOptions,
  );
  router.addRoute(
    "/settings/verification",
    lazyView(() => import("/js/views/settings/verificationSettings.view.js")),
    settingsRouteOptions,
  );
  router.addRoute(
    "/settings/advanced",
    lazyView(() => import("/js/views/settings/advancedSettings.view.js")),
    settingsRouteOptions,
  );
  const pluginsRouteOptions = {
    layoutOptions: { activeNavItem: "plugins" },
  };
  router.addRoute(
    "/plugins/installed",
    lazyView(() => import("/js/views/installedPlugins.view.js")),
    {
      layoutOptions: { activeNavItem: "plugins", isNavItemPage: !!session },
    },
  );
  router.addRoute(
    "/plugin/:pluginId/settings",
    lazyView(() => import("/js/views/pluginSettings.view.js")),
    pluginsRouteOptions,
  );
  const pageSidebarItem = (params) =>
    pluginService.getPageSidebarItem(params.pluginId, params.pageId);
  router.addRoute(
    "/plugin/:pluginId/pages/:pageId",
    lazyView(() => import("/js/views/pluginPage.view.js")),
    {
      layoutOptions: {
        activeNavItem: (params) => (pageSidebarItem(params) ? null : "plugins"),
        activePluginSidebarItem: pageSidebarItem,
      },
    },
  );
  router.addRoute(
    "/plugins/community",
    lazyView(() => import("/js/views/communityPlugins.view.js")),
    {
      // Logged out, the Plugins nav item points here instead
      layoutOptions: { activeNavItem: "plugins", isNavItemPage: !session },
    },
  );
  router.addRoute(
    "/plugins/community/:pluginId",
    lazyView(() => import("/js/views/communityPluginListing.view.js")),
    pluginsRouteOptions,
  );
  router.addRedirects({
    // Current user profile shortcut
    "/profile": async () => {
      if (!session) return "/";
      try {
        const currentUser = await dataLayer.declarative.ensureCurrentUser();
        return linkToProfile(currentUser);
      } catch {
        return "/";
      }
    },
  });
  router.setNotFoundView(lazyView(() => import("/js/views/notFound.view.js")));
  router.setErrorViewResolver((error) => {
    // This can happen if a page URL has an invalid handle
    if (error instanceof HandleNotFoundError) {
      return lazyView(() => import("/js/views/accountNotFound.view.js"));
    }
    console.error(error);
    return lazyView(() => import("/js/views/pageError.view.js"));
  });

  router.renderRoute(({ view, params, container, layout }) => {
    return view({
      root: container,
      layout,
      router,
      params,
      context,
    });
  });

  router.on("navigate", () => {
    document.querySelectorAll("dialog[open]").forEach((dialog) => {
      const wrapper = dialog.closest("[data-dialog-wrapper]");
      if (wrapper && typeof wrapper.close === "function") {
        wrapper.close();
      } else {
        closeWithAnimation(dialog);
      }
    });
  });

  const mainLayout = new MainLayout(context, router);
  router.setLayout(mainLayout);

  router.mount(document.getElementById("app-root"));

  // attach to window since it's used in some nested functions
  window.router = router;

  // intercept in-app links
  document.addEventListener("click", (e) => {
    const anchor = e.target.closest("a");
    if (!anchor || anchor.dataset.external) {
      return;
    }
    // Don't intercept if e.preventDefault() was already called
    if (e.defaultPrevented) {
      return;
    }
    // Let the browser handle alt-click (download)
    if (e.altKey) {
      return;
    }
    const parsedUrl = new URL(anchor.href, window.location.href);
    // The plugin preview param only takes effect at bootstrap, so these links
    // need a full page load
    if (parsedUrl.searchParams.has(PLUGIN_PREVIEW_QUERY_PARAM)) {
      return;
    }
    if (anchor.href.startsWith("/")) {
      e.preventDefault();
      return router.go(anchor.href);
    }
    // Handle direct .bsky.social links
    if (parsedUrl.hostname.endsWith(".bsky.social")) {
      const handle = parsedUrl.hostname;
      e.preventDefault();
      return router.go(`/profile/${handle}`);
    }
    if (isInAppLinkHostname(parsedUrl.hostname)) {
      const relativePath = parsedUrl.pathname;
      // Only intercept in-app links if there's a match in the router
      if (
        router.hasRoute(relativePath) &&
        !relativePath.startsWith("/messages/settings")
      ) {
        e.preventDefault();
        router.go(parsedUrl.pathname + parsedUrl.search + parsedUrl.hash);
      }
    }
  });

  router.load(window.location.pathname ?? "/").catch((error) => {
    console.error("Error loading initial route:", error);
  });

  // Sometimes clicks get swallowed after swipe-back navigations on iOS safari
  // Adding a global touchstart listener fixes this for some reason
  document.addEventListener("touchstart", () => {}, { passive: true });
}
