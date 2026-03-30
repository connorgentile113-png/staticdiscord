(function () {
  const firebaseApi = window.StaticDiscordFirebase;

  if (!firebaseApi) {
    throw new Error("StaticDiscordFirebase is not loaded.");
  }

  const ui = {
    profileInput: null,
    profileSave: null,
    serverList: null,
    specialList: null,
    panelTitle: null,
    panelMeta: null,
    panelActions: null,
    panelContent: null,
    memberList: null,
    chatTitle: null,
    chatMeta: null,
    messageList: null,
    typingBar: null,
    emptyState: null,
    composer: null,
    messageInput: null,
    userBadge: null,
    presencePill: null,
    signOut: null,
  };

  const state = {
    assetBase: ".",
    auth: null,
    profile: null,
    servers: [],
    publicServers: [],
    friends: [],
    channels: [],
    members: [],
    messages: [],
    presence: {},
    typing: {},
    activeView: "servers",
    activeServerId: null,
    activeChannelId: null,
    activeDmThreadId: null,
    activeDmUserId: null,
    unreadCounts: {},
    rootUnsubscribers: [],
    contextUnsubscribers: [],
    messageUnsubscribers: [],
    typingTimer: null,
    authMode: "login",
  };

  async function bootstrapApp(options) {
    state.assetBase = options.assetBase || ".";
    firebaseApi.connectFirebase(options.firebaseConfig);

    const authUser = await firebaseApi.getSessionUser();
    if (!authUser) {
      renderAuthScreen();
      bindAuthEvents();
      return;
    }

    await startAuthenticatedApp(authUser);
  }

  async function startAuthenticatedApp(authUser) {
    cleanupSubscriptions(state.messageUnsubscribers);
    cleanupSubscriptions(state.contextUnsubscribers);
    cleanupSubscriptions(state.rootUnsubscribers);

    state.auth = authUser;
    const remoteProfile = await firebaseApi.fetchUserProfile(authUser.uid);
    const defaultName =
      (remoteProfile && remoteProfile.displayName) ||
      deriveDisplayName(authUser) ||
      `Guest ${authUser.uid.slice(0, 4)}`;
    const defaultAccent = (remoteProfile && remoteProfile.accent) || colorFromUid(authUser.uid);

    state.profile = {
      displayName: defaultName,
      accent: defaultAccent,
    };

    renderShell();
    bindUiEvents();

    await firebaseApi.setProfile({
      uid: authUser.uid,
      displayName: defaultName,
      accent: defaultAccent,
    });

    await handlePendingShare();
    subscribeRootData();
  }

  function renderAuthScreen() {
    document.body.innerHTML = `
      <main class="auth-shell">
        <section class="auth-hero">
          <div class="auth-hero__badge">Static Discord</div>
          <h1>Servers, DMs, invites, and discovery.</h1>
          <p>
            Sign in with a username and password, then browse public servers, friend people,
            build private groups, and join invite links with <code>?share=code</code>.
          </p>
        </section>

        <section class="auth-card">
          <div class="auth-tabs">
            <button class="auth-tab ${state.authMode === "login" ? "is-active" : ""}" data-auth-mode="login" type="button">Login</button>
            <button class="auth-tab ${state.authMode === "signup" ? "is-active" : ""}" data-auth-mode="signup" type="button">Sign up</button>
          </div>

          <form class="auth-form" data-auth-form>
            <div>
              <div class="eyebrow">Account</div>
              <h2>${state.authMode === "login" ? "Welcome back" : "Create your account"}</h2>
            </div>

            <label class="field">
              <span>Username</span>
              <input data-auth-username maxlength="24" autocomplete="username" placeholder="Pick a username" />
            </label>

            <label class="field">
              <span>Password</span>
              <input data-auth-password type="password" minlength="6" autocomplete="${state.authMode === "login" ? "current-password" : "new-password"}" placeholder="At least 6 characters" />
            </label>

            <p class="auth-help">
              Your login username is separate from your display name, which you can edit later inside the app.
            </p>

            <p class="auth-error" data-auth-error hidden></p>

            <button class="primary-action auth-submit" type="submit">
              ${state.authMode === "login" ? "Log in" : "Create account"}
            </button>
          </form>
        </section>
      </main>
    `;
  }

  function bindAuthEvents() {
    const form = document.querySelector("[data-auth-form]");
    const error = document.querySelector("[data-auth-error]");
    const usernameInput = document.querySelector("[data-auth-username]");
    const passwordInput = document.querySelector("[data-auth-password]");
    const modeButtons = Array.from(document.querySelectorAll("[data-auth-mode]"));

    modeButtons.forEach(function (button) {
      button.addEventListener("click", function () {
        state.authMode = button.getAttribute("data-auth-mode");
        renderAuthScreen();
        bindAuthEvents();
      });
    });

    form.addEventListener("submit", async function (event) {
      event.preventDefault();
      error.hidden = true;
      error.textContent = "";

      const username = usernameInput.value.trim();
      const password = passwordInput.value;

      if (!/^[a-zA-Z0-9._-]{3,24}$/.test(username)) {
        error.hidden = false;
        error.textContent = "Use 3-24 letters, numbers, dots, underscores, or hyphens for your username.";
        return;
      }

      if (password.length < 6) {
        error.hidden = false;
        error.textContent = "Passwords must be at least 6 characters.";
        return;
      }

      try {
        const user =
          state.authMode === "login"
            ? await firebaseApi.signInWithPassword({ username: username, password: password })
            : await firebaseApi.signUpWithPassword({ username: username, password: password });

        await startAuthenticatedApp(user);
      } catch (authError) {
        error.hidden = false;
        error.textContent = mapAuthError(authError);
      }
    });
  }

  function renderShell() {
    document.body.innerHTML = `
      <div class="app-shell">
        <aside class="server-rail">
          <div class="brand-mark">SD</div>
          <div class="special-list" data-special-list></div>
          <div class="server-list" data-server-list></div>
        </aside>

        <aside class="channel-pane">
          <div class="pane-header pane-header--stack">
            <div>
              <div class="eyebrow" data-panel-meta>Workspace</div>
              <h2 data-panel-title>Channels</h2>
            </div>
            <div class="toolbar" data-panel-actions></div>
          </div>
          <div class="panel-content" data-panel-content></div>
          <div class="profile-card">
            <div class="profile-card__top">
              <div class="avatar avatar--large" data-user-avatar></div>
              <div>
                <div class="profile-card__name" data-user-badge>Name</div>
                <div class="presence-pill" data-presence-pill>Online</div>
              </div>
            </div>
            <label class="field">
              <span>Display name</span>
              <input data-profile-input maxlength="24" placeholder="Choose a nickname" />
            </label>
            <div class="profile-actions">
              <button class="primary-action" data-profile-save type="button">Save profile</button>
              <button class="secondary-action" data-sign-out type="button">Log out</button>
            </div>
          </div>
        </aside>

        <main class="chat-pane">
          <header class="chat-header">
            <div>
              <div class="chat-header__title" data-chat-title>Pick a conversation</div>
              <div class="chat-header__meta" data-chat-meta>
                Public server browsing, invite links, and friend DMs are all enabled.
              </div>
            </div>
          </header>

          <section class="message-pane">
            <div class="empty-state" data-empty-state>
              <h3>Static Discord</h3>
              <p>Open a server, browse public spaces, or jump into DMs with friends.</p>
            </div>
            <div class="message-list" data-message-list></div>
          </section>

          <footer class="composer-wrap">
            <div class="typing-bar" data-typing-bar></div>
            <form class="composer" data-composer>
              <input
                data-message-input
                type="text"
                maxlength="1200"
                placeholder="Type a message"
                autocomplete="off"
              />
              <button class="primary-action" type="submit">Send</button>
            </form>
          </footer>
        </main>

        <aside class="member-pane">
          <div class="pane-header">
            <div>
              <div class="eyebrow">People</div>
              <h2>Members</h2>
            </div>
          </div>
          <div class="member-list" data-member-list></div>
        </aside>
      </div>
    `;

    ui.profileInput = document.querySelector("[data-profile-input]");
    ui.profileSave = document.querySelector("[data-profile-save]");
    ui.serverList = document.querySelector("[data-server-list]");
    ui.specialList = document.querySelector("[data-special-list]");
    ui.panelTitle = document.querySelector("[data-panel-title]");
    ui.panelMeta = document.querySelector("[data-panel-meta]");
    ui.panelActions = document.querySelector("[data-panel-actions]");
    ui.panelContent = document.querySelector("[data-panel-content]");
    ui.memberList = document.querySelector("[data-member-list]");
    ui.chatTitle = document.querySelector("[data-chat-title]");
    ui.chatMeta = document.querySelector("[data-chat-meta]");
    ui.messageList = document.querySelector("[data-message-list]");
    ui.typingBar = document.querySelector("[data-typing-bar]");
    ui.emptyState = document.querySelector("[data-empty-state]");
    ui.composer = document.querySelector("[data-composer]");
    ui.messageInput = document.querySelector("[data-message-input]");
    ui.userBadge = document.querySelector("[data-user-badge]");
    ui.presencePill = document.querySelector("[data-presence-pill]");
    ui.signOut = document.querySelector("[data-sign-out]");
  }

  function bindUiEvents() {
    ui.profileInput.value = state.profile.displayName;
    ui.userBadge.textContent = state.profile.displayName;
    ui.presencePill.textContent = "Online";
    paintCurrentAvatar();

    ui.profileSave.addEventListener("click", async function () {
      const displayName = ui.profileInput.value.trim().slice(0, 24);
      if (!displayName) {
        ui.profileInput.focus();
        return;
      }

      state.profile.displayName = displayName;
      ui.userBadge.textContent = displayName;
      paintCurrentAvatar();

      await firebaseApi.setProfile({
        uid: state.auth.uid,
        displayName: displayName,
        accent: state.profile.accent,
      });

      await syncPresenceForActiveContext();
      rerenderMembers();
      rerenderMessages();
    });

    ui.signOut.addEventListener("click", async function () {
      cleanupSubscriptions(state.messageUnsubscribers);
      cleanupSubscriptions(state.contextUnsubscribers);
      cleanupSubscriptions(state.rootUnsubscribers);
      await firebaseApi.signOutUser();
      resetState();
      renderAuthScreen();
      bindAuthEvents();
    });

    ui.composer.addEventListener("submit", async function (event) {
      event.preventDefault();
      const content = ui.messageInput.value.trim();
      if (!content) {
        return;
      }

      if (state.activeView === "servers" && state.activeServerId && state.activeChannelId) {
        await firebaseApi.sendMessage({
          serverId: state.activeServerId,
          channelId: state.activeChannelId,
          uid: state.auth.uid,
          displayName: state.profile.displayName,
          accent: state.profile.accent,
          content: content,
        });
      }

      if (state.activeView === "dms" && state.activeDmThreadId) {
        await firebaseApi.sendDmMessage({
          threadId: state.activeDmThreadId,
          uid: state.auth.uid,
          displayName: state.profile.displayName,
          accent: state.profile.accent,
          content: content,
        });
      }

      ui.messageInput.value = "";
      if (state.activeServerId && state.activeChannelId) {
        firebaseApi.stopTypingState(state.activeServerId, state.activeChannelId, state.auth.uid);
      }
    });

    ui.messageInput.addEventListener("input", function () {
      if (state.activeView !== "servers" || !state.activeServerId || !state.activeChannelId) {
        return;
      }

      if (!ui.messageInput.value.trim()) {
        firebaseApi.stopTypingState(state.activeServerId, state.activeChannelId, state.auth.uid);
        return;
      }

      firebaseApi.setTypingState({
        serverId: state.activeServerId,
        channelId: state.activeChannelId,
        uid: state.auth.uid,
        displayName: state.profile.displayName,
      });

      window.clearTimeout(state.typingTimer);
      state.typingTimer = window.setTimeout(function () {
        if (!ui.messageInput.value.trim()) {
          firebaseApi.stopTypingState(state.activeServerId, state.activeChannelId, state.auth.uid);
          return;
        }

        firebaseApi.setTypingState({
          serverId: state.activeServerId,
          channelId: state.activeChannelId,
          uid: state.auth.uid,
          displayName: state.profile.displayName,
        });
      }, 2400);
    });
  }

  async function handlePendingShare() {
    const params = new URLSearchParams(window.location.search);
    const shareCode = params.get("share");
    if (!shareCode) {
      return;
    }

    try {
      state.activeServerId = await firebaseApi.joinServerByInvite({
        uid: state.auth.uid,
        code: shareCode,
        displayName: state.profile.displayName,
        accent: state.profile.accent,
      });
      state.activeView = "servers";
      params.delete("share");
      const next = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ""}`;
      window.history.replaceState({}, "", next);
    } catch (error) {
      console.error(error);
    }
  }

  function subscribeRootData() {
    cleanupSubscriptions(state.rootUnsubscribers);

    state.rootUnsubscribers.push(
      firebaseApi.listenServers(state.auth.uid, function (servers) {
        state.servers = servers;
        if (!state.activeServerId || !servers.some(function (server) { return server.id === state.activeServerId; })) {
          state.activeServerId = servers[0] ? servers[0].id : null;
        }
        rerenderRail();
        rerenderPanel();
        if (state.activeView === "servers") {
          refreshContext();
        }
      }),
    );

    state.rootUnsubscribers.push(
      firebaseApi.listenPublicServers(function (servers) {
        state.publicServers = servers;
        if (state.activeView === "discover") {
          rerenderPanel();
        }
      }),
    );

    state.rootUnsubscribers.push(
      firebaseApi.listenFriends(state.auth.uid, function (friends) {
        state.friends = friends;
        const accepted = getAcceptedFriends();
        if (state.activeView === "dms" && !state.activeDmThreadId && accepted[0]) {
          state.activeDmThreadId = accepted[0].dmThreadId || null;
          state.activeDmUserId = accepted[0].id;
        }
        rerenderPanel();
        if (state.activeView === "dms") {
          refreshContext();
        }
      }),
    );

    state.rootUnsubscribers.push(
      firebaseApi.listenPresence(function (presence) {
        state.presence = presence;
        rerenderMembers();
        rerenderPanel();
      }),
    );
  }

  function refreshContext() {
    cleanupSubscriptions(state.messageUnsubscribers);
    cleanupSubscriptions(state.contextUnsubscribers);
    state.channels = [];
    state.members = [];
    state.messages = [];
    state.typing = {};
    rerenderMessages();
    rerenderMembers();
    rerenderTyping();

    if (state.activeView === "servers") {
      if (!state.activeServerId) {
        rerenderPanel();
        return;
      }

      state.contextUnsubscribers.push(
        firebaseApi.listenChannels(state.activeServerId, function (channels) {
          state.channels = channels;
          if (!state.activeChannelId || !channels.some(function (channel) { return channel.id === state.activeChannelId; })) {
            state.activeChannelId = channels[0] ? channels[0].id : null;
          }
          rerenderPanel();
          subscribeServerMessages();
        }),
      );

      state.contextUnsubscribers.push(
        firebaseApi.listenMembers(state.activeServerId, function (members) {
          state.members = members;
          rerenderMembers();
        }),
      );

      rerenderPanel();
      return;
    }

    if (state.activeView === "dms") {
      const accepted = getAcceptedFriends();
      if (!state.activeDmThreadId && accepted[0]) {
        state.activeDmThreadId = accepted[0].dmThreadId || null;
        state.activeDmUserId = accepted[0].id;
      }

      if (state.activeDmThreadId) {
        state.messageUnsubscribers.push(
          firebaseApi.listenDmMessages(state.activeDmThreadId, function (messages) {
            state.messages = messages;
            rerenderMessages();
          }),
        );
      }

      rerenderPanel();
      rerenderMembers();
      syncPresenceForActiveContext();
      return;
    }

    rerenderPanel();
    rerenderMembers();
  }

  function subscribeServerMessages() {
    cleanupSubscriptions(state.messageUnsubscribers);
    state.typing = {};
    rerenderTyping();

    if (!state.activeServerId || !state.activeChannelId) {
      rerenderMessages();
      return;
    }

    syncPresenceForActiveContext();

    state.messageUnsubscribers.push(
      firebaseApi.listenMessages(state.activeServerId, state.activeChannelId, function (messages) {
        state.messages = messages;
        rerenderMessages();
      }),
    );

    state.messageUnsubscribers.push(
      firebaseApi.listenTyping(state.activeServerId, state.activeChannelId, function (typing) {
        state.typing = typing;
        rerenderTyping();
      }),
    );
  }

  function rerenderRail() {
    ui.specialList.innerHTML = "";
    ui.serverList.innerHTML = "";

    const specialViews = [
      { id: "dms", label: "@", title: "Direct Messages" },
      { id: "discover", label: "S", title: "Server Store" },
    ];

    specialViews.forEach(function (item) {
      const button = document.createElement("button");
      button.type = "button";
      let labelText = item.label;
      if (item.id === "dms") {
        const incoming = state.friends.filter(function (f) { return f.status === "incoming"; }).length;
        if (incoming > 0) {
          labelText = `@+${incoming}`;
        }
      }
      button.className = `server-pill ${state.activeView === item.id ? "is-active" : ""}`;
      button.textContent = labelText;
      button.title = item.title;
      button.addEventListener("click", function () {
        state.activeView = item.id;
        refreshContext();
      });
      ui.specialList.append(button);
    });

    state.servers.forEach(function (server) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `server-pill ${state.activeView === "servers" && server.id === state.activeServerId ? "is-active" : ""}`;
      button.textContent = (server.name || "?").slice(0, 2).toUpperCase();
      button.title = server.name || "Server";
      button.addEventListener("click", function () {
        state.activeView = "servers";
        state.activeServerId = server.id;
        state.activeChannelId = null;
        refreshContext();
      });
      ui.serverList.append(button);
    });
  }

  function rerenderPanel() {
    rerenderRail();
    ui.panelActions.innerHTML = "";
    ui.panelContent.innerHTML = "";

    if (state.activeView === "servers") {
      renderServerPanel();
      return;
    }

    if (state.activeView === "dms") {
      renderDmPanel();
      return;
    }

    renderDiscoverPanel();
  }

  function renderServerPanel() {
    const activeServer = getActiveServer();
    ui.panelMeta.textContent = activeServer ? activeServer.visibility || "private" : "Workspace";
    ui.panelTitle.textContent = activeServer ? activeServer.name : "Servers";

    appendToolbarButton("New Server", handleCreateServer, "secondary-action");

    if (activeServer) {
      if (canManageChannels()) {
        appendToolbarButton("New Channel", handleCreateChannel, "secondary-action");
      }
      if (isServerOwner()) {
        appendToolbarButton(activeServer.visibility === "public" ? "Make Private" : "Make Public", handleToggleVisibility, "secondary-action");
        appendToolbarButton("Rename", handleRenameServer, "secondary-action");
        appendToolbarButton("Delete Server", handleDeleteServer, "secondary-action");
      } else {
        appendToolbarButton("Leave Server", handleLeaveServer, "secondary-action");
      }
      appendToolbarButton("Share Link", handleShareLink, "primary-action");
    }

    if (!activeServer) {
      const empty = document.createElement("div");
      empty.className = "list-empty";
      empty.textContent = "Create a server or join one from Discover.";
      ui.panelContent.append(empty);
      return;
    }

    if (activeServer.description) {
      const blurb = document.createElement("div");
      blurb.className = "panel-blurb";
      blurb.textContent = activeServer.description;
      ui.panelContent.append(blurb);
    }

    state.channels.forEach(function (channel) {
      const row = document.createElement("div");
      row.className = `channel-row ${channel.id === state.activeChannelId ? "is-active" : ""}`;
      row.style.display = "flex";
      row.style.alignItems = "center";
      row.style.gap = "8px";

      const button = document.createElement("button");
      button.type = "button";
      button.style.flex = "1";
      button.style.background = "transparent";
      button.style.border = "0";
      button.style.color = "inherit";
      button.style.textAlign = "left";
      button.style.cursor = "pointer";
      button.style.display = "flex";
      button.style.alignItems = "center";
      button.style.gap = "8px";
      const unread = (state.unreadCounts || {})[channel.id];
      const unreadHtml = unread ? `<span class="unread-badge"></span>` : "";
      button.innerHTML = `<span class="channel-hash">#</span><span class="channel-row__name">${escapeHtml(channel.name)}</span>${unreadHtml}`;
      button.addEventListener("click", function () {
        state.activeChannelId = channel.id;
        subscribeServerMessages();
        rerenderPanel();
      });

      if (canManageChannels()) {
        const deleteBtn = document.createElement("button");
        deleteBtn.type = "button";
        deleteBtn.className = "channel-delete-btn";
        deleteBtn.title = "Delete channel";
        deleteBtn.textContent = "✕";
        deleteBtn.style.background = "transparent";
        deleteBtn.style.border = "0";
        deleteBtn.style.color = "var(--muted)";
        deleteBtn.style.cursor = "pointer";
        deleteBtn.style.fontSize = "0.8rem";
        deleteBtn.style.padding = "4px 6px";
        deleteBtn.style.borderRadius = "6px";
        deleteBtn.style.display = "none";
        deleteBtn.addEventListener("click", function (e) {
          e.stopPropagation();
          handleDeleteChannel(channel);
        });
        row.addEventListener("mouseenter", function () { deleteBtn.style.display = "block"; });
        row.addEventListener("mouseleave", function () { deleteBtn.style.display = "none"; });
        row.appendChild(button);
        row.appendChild(deleteBtn);
      } else {
        row.appendChild(button);
      }

      ui.panelContent.appendChild(row);
    });
  }

  function renderDmPanel() {
    ui.panelMeta.textContent = "Social";
    ui.panelTitle.textContent = "Direct Messages";
    appendToolbarButton("Add Friend", handleAddFriend, "primary-action");
    appendToolbarButton("New Group", handleCreatePrivateGroup, "secondary-action");

    const friends = state.friends;
    const incoming = friends.filter(function (f) { return f.status === "incoming"; });
    const accepted = friends.filter(function (f) { return f.status === "accepted"; });

    // Incoming requests section
    if (incoming.length > 0) {
      const sectionLabel = document.createElement("div");
      sectionLabel.className = "eyebrow";
      sectionLabel.style.marginBottom = "8px";
      sectionLabel.textContent = "Incoming Requests";
      ui.panelContent.append(sectionLabel);

      incoming.forEach(function (friend) {
        const row = document.createElement("div");
        row.className = "friend-row";
        row.innerHTML = `
          <div class="avatar" style="background:${friend.accent || "#5865f2"}">${escapeHtml(
            (friend.displayName || "?").slice(0, 1).toUpperCase(),
          )}</div>
          <div class="friend-row__body">
            <div class="friend-row__name">${escapeHtml(friend.displayName || "Friend")}</div>
            <div class="friend-row__meta">wants to be friends</div>
          </div>
        `;

        const acceptBtn = document.createElement("button");
        acceptBtn.type = "button";
        acceptBtn.className = "primary-action friend-row__action";
        acceptBtn.textContent = "Accept";
        acceptBtn.addEventListener("click", async function (event) {
          event.stopPropagation();
          state.activeDmThreadId = await firebaseApi.acceptFriendRequest({
            uid: state.auth.uid,
            friendUid: friend.id,
          });
          state.activeDmUserId = friend.id;
          refreshContext();
        });

        const declineBtn = document.createElement("button");
        declineBtn.type = "button";
        declineBtn.className = "secondary-action friend-row__action";
        declineBtn.textContent = "Decline";
        declineBtn.addEventListener("click", async function (event) {
          event.stopPropagation();
          await firebaseApi.declineFriendRequest({
            uid: state.auth.uid,
            friendUid: friend.id,
          });
        });

        row.append(acceptBtn);
        row.append(declineBtn);
        ui.panelContent.append(row);
      });

      const spacer = document.createElement("div");
      spacer.style.height = "16px";
      ui.panelContent.append(spacer);
    }

    // Accepted DM channels section
    if (accepted.length > 0) {
      const sectionLabel = document.createElement("div");
      sectionLabel.className = "eyebrow";
      sectionLabel.style.marginBottom = "8px";
      sectionLabel.textContent = "Messages";
      ui.panelContent.append(sectionLabel);

      accepted.forEach(function (friend) {
        const row = document.createElement("button");
        row.type = "button";
        row.className = `channel-row ${friend.id === state.activeDmUserId ? "is-active" : ""}`;
        const dmUnread = (state.unreadCounts || {})[friend.dmThreadId] || 0;
        const unreadDot = dmUnread > 0 ? `<span class="unread-badge"></span>` : "";
        row.innerHTML = `
          <span class="channel-hash">@</span>
          <span class="channel-row__name">${escapeHtml(friend.displayName || "Friend")}</span>
          ${unreadDot}
        `;
        row.addEventListener("click", function () {
          state.activeDmThreadId = friend.dmThreadId;
          state.activeDmUserId = friend.id;
          refreshContext();
        });
        ui.panelContent.append(row);
      });
    }

    if (friends.length === 0) {
      const empty = document.createElement("div");
      empty.className = "list-empty";
      empty.textContent = "Add a friend by username to start DMs.";
      ui.panelContent.append(empty);
    }
  }

  function renderDiscoverPanel() {
    ui.panelMeta.textContent = "Explore";
    ui.panelTitle.textContent = "Server Store";

    const publicServers = state.publicServers.filter(function (server) {
      return !state.servers.some(function (owned) {
        return owned.id === server.id;
      });
    });

    if (!publicServers.length) {
      const empty = document.createElement("div");
      empty.className = "list-empty";
      empty.textContent = "No public servers yet. Make one public to see it here.";
      ui.panelContent.append(empty);
      return;
    }

    publicServers.forEach(function (server) {
      const card = document.createElement("article");
      card.className = "list-card";
      card.innerHTML = `
        <div class="list-card__title">${escapeHtml(server.name || "Public Server")}</div>
        <div class="list-card__meta">${escapeHtml(server.description || "No description yet.")}</div>
      `;

      const actions = document.createElement("div");
      actions.className = "list-card__actions";

      const join = document.createElement("button");
      join.type = "button";
      join.className = "primary-action";
      join.textContent = "Join";
      join.addEventListener("click", async function () {
        await firebaseApi.joinPublicServer({
          serverId: server.id,
          uid: state.auth.uid,
          displayName: state.profile.displayName,
          accent: state.profile.accent,
        });
        state.activeView = "servers";
        state.activeServerId = server.id;
      });

      const share = document.createElement("button");
      share.type = "button";
      share.className = "secondary-action";
      share.textContent = "Copy Link";
      share.addEventListener("click", function () {
        copyShareLink(server.inviteCode);
      });

      actions.append(join, share);
      card.append(actions);
      ui.panelContent.append(card);
    });
  }

  async function handleCreateServer() {
    const name = window.prompt("Server name", "Static Lounge");
    if (!name) {
      return;
    }

    const visibility = window.prompt("Visibility: public or private", "private");
    const description = window.prompt("Short description", "A new server");

    const serverId = await firebaseApi.createServer({
      uid: state.auth.uid,
      displayName: state.profile.displayName,
      accent: state.profile.accent,
      name: name.trim().slice(0, 40),
      description: (description || "").trim().slice(0, 120),
      visibility: visibility === "public" ? "public" : "private",
    });

    state.activeView = "servers";
    state.activeServerId = serverId;
    state.activeChannelId = null;
    refreshContext();
  }

  async function handleCreateChannel() {
    if (!state.activeServerId) {
      return;
    }

    const name = window.prompt("Channel name", "general");
    if (!name) {
      return;
    }

    state.activeChannelId = await firebaseApi.createChannel({
      serverId: state.activeServerId,
      uid: state.auth.uid,
      name: slugifyChannel(name),
    });

    subscribeServerMessages();
    rerenderPanel();
  }

  async function handleToggleVisibility() {
    const server = getActiveServer();
    if (!server) {
      return;
    }

    const nextVisibility = server.visibility === "public" ? "private" : "public";
    await firebaseApi.updateServerSettings({
      serverId: server.id,
      visibility: nextVisibility,
    });
  }

  async function handleDeleteServer() {
    const server = getActiveServer();
    if (!server || !isServerOwner()) {
      return;
    }

    const confirm = window.confirm(`Permanently delete "${server.name}"? This cannot be undone.`);
    if (!confirm) {
      return;
    }

    await firebaseApi.deleteServer({ serverId: server.id });
    state.activeServerId = null;
    state.activeChannelId = null;
    refreshContext();
  }

  async function handleDeleteChannel(channel) {
    const server = getActiveServer();
    if (!server || !canManageChannels()) {
      return;
    }

    const confirm = window.confirm(`Delete #${channel.name}? Messages will be lost.`);
    if (!confirm) {
      return;
    }

    await firebaseApi.deleteChannel({
      serverId: server.id,
      channelId: channel.id,
    });

    if (state.activeChannelId === channel.id) {
      state.activeChannelId = null;
      refreshContext();
    } else {
      rerenderPanel();
    }
  }

  function handleShareLink() {
    const server = getActiveServer();
    if (!server || !server.inviteCode) {
      return;
    }

    copyShareLink(server.inviteCode);
  }

  async function handleRenameServer() {
    const server = getActiveServer();
    if (!server || !isServerOwner()) {
      return;
    }

    const newName = window.prompt("New server name", server.name);
    if (!newName || newName === server.name) {
      return;
    }

    await firebaseApi.updateServerSettings({
      serverId: server.id,
      name: newName.trim().slice(0, 40),
    });
  }

  async function handleLeaveServer() {
    const server = getActiveServer();
    if (!server) {
      return;
    }

    const confirm = window.confirm(`Leave "${server.name}"?`);
    if (!confirm) {
      return;
    }

    await firebaseApi.leaveServer({
      serverId: server.id,
      uid: state.auth.uid,
    });

    state.activeServerId = null;
    state.activeChannelId = null;
    state.activeView = "servers";
    refreshContext();
  }

  async function handleEditMessage(message) {
    const newContent = window.prompt("Edit message", message.content);
    if (newContent === null || newContent === message.content) {
      return;
    }

    if (state.activeView === "servers") {
      await firebaseApi.editMessage({
        serverId: state.activeServerId,
        channelId: state.activeChannelId,
        messageId: message.id,
        content: newContent.trim(),
      });
    } else if (state.activeView === "dms") {
      await firebaseApi.editDmMessage({
        threadId: state.activeDmThreadId,
        messageId: message.id,
        content: newContent.trim(),
      });
    }
  }

  async function handleDeleteMessage(message) {
    const confirm = window.confirm("Delete this message?");
    if (!confirm) {
      return;
    }

    if (state.activeView === "servers") {
      await firebaseApi.deleteMessage({
        serverId: state.activeServerId,
        channelId: state.activeChannelId,
        messageId: message.id,
      });
    } else if (state.activeView === "dms") {
      await firebaseApi.deleteDmMessage({
        threadId: state.activeDmThreadId,
        messageId: message.id,
      });
    }
  }

  async function handleReaction(message, emoji) {
    if (state.activeView === "servers") {
      await firebaseApi.addReaction({
        serverId: state.activeServerId,
        channelId: state.activeChannelId,
        messageId: message.id,
        emoji: emoji,
      });
    }
  }

  async function handleKickMember(member) {
    const server = getActiveServer();
    if (!server || !isServerOwner()) {
      return;
    }

    const confirm = window.confirm(`Remove "${member.displayName}" from the server?`);
    if (!confirm) {
      return;
    }

    await firebaseApi.removeMember({
      serverId: server.id,
      memberId: member.id,
    });
  }

  async function handleAddFriend() {
    const username = window.prompt("Friend username");
    if (!username) {
      return;
    }

    try {
      await firebaseApi.createFriendRequest({
        uid: state.auth.uid,
        friendUsername: username.trim(),
      });
    } catch (error) {
      window.alert(error.message || "Could not send friend request.");
    }
  }

  async function handleCreatePrivateGroup() {
    const accepted = getAcceptedFriends();
    if (!accepted.length) {
      window.alert("Add and accept friends first.");
      return;
    }

    const name = window.prompt("Private server name", "Friends HQ");
    if (!name) {
      return;
    }

    const available = accepted.map(function (friend) {
      return friend.usernameLower || friend.displayName.toLowerCase();
    });
    const raw = window.prompt(`Invite friends by username, comma separated.\nAvailable: ${available.join(", ")}`);
    if (!raw) {
      return;
    }

    const picked = raw
      .split(",")
      .map(function (item) {
        return item.trim().toLowerCase();
      })
      .filter(Boolean);

    const friendIds = accepted
      .filter(function (friend) {
        return picked.includes(friend.usernameLower || "");
      })
      .map(function (friend) {
        return friend.id;
      });

    if (!friendIds.length) {
      window.alert("No matching accepted friends were selected.");
      return;
    }

    state.activeView = "servers";
    state.activeServerId = await firebaseApi.createPrivateServerWithFriends({
      uid: state.auth.uid,
      displayName: state.profile.displayName,
      accent: state.profile.accent,
      name: name.trim().slice(0, 40),
      friendIds: friendIds,
    });
    state.activeChannelId = null;
    refreshContext();
  }

  function rerenderMessages() {
    ui.messageList.innerHTML = "";

    const activeServer = getActiveServer();
    const activeChannel = state.channels.find(function (channel) {
      return channel.id === state.activeChannelId;
    });
    const activeFriend = getActiveFriend();

    if (state.activeView === "servers" && activeChannel) {
      ui.emptyState.hidden = state.messages.length > 0;
      ui.chatTitle.textContent = `# ${activeChannel.name}`;
      ui.chatMeta.textContent = `${activeServer ? activeServer.name : "Server"} • ${activeServer && activeServer.visibility ? activeServer.visibility : "private"}`;
      ui.messageInput.disabled = false;
      ui.messageInput.placeholder = `Message #${activeChannel.name}`;
    } else if (state.activeView === "dms" && activeFriend) {
      ui.emptyState.hidden = state.messages.length > 0;
      ui.chatTitle.textContent = activeFriend.displayName || "Direct Message";
      ui.chatMeta.textContent = `Direct message with ${activeFriend.displayName || "friend"}`;
      ui.messageInput.disabled = false;
      ui.messageInput.placeholder = `Message ${activeFriend.displayName || "friend"}`;
    } else if (state.activeView === "discover") {
      ui.emptyState.hidden = false;
      ui.chatTitle.textContent = "Server Store";
      ui.chatMeta.textContent = "Join public servers or copy an invite link.";
      ui.messageInput.disabled = true;
      ui.messageInput.placeholder = "Select a conversation";
    } else {
      ui.emptyState.hidden = false;
      ui.chatTitle.textContent = "Pick a conversation";
      ui.chatMeta.textContent = "Open a server, DM, or invite.";
      ui.messageInput.disabled = true;
      ui.messageInput.placeholder = "Select a conversation";
    }

    state.messages.forEach(function (message) {
      const row = document.createElement("article");
      row.className = "message";
      const time = formatTimestamp(message.createdAt);
      const isOwn = message.uid === state.auth.uid;
      const edited = message.editedAt ? " (edited)" : "";
      const reactions = message.reactions || [];

      let reactionsHtml = "";
      if (reactions.length > 0) {
        reactionsHtml = `<div class="message__reactions">`;
        reactions.forEach(function (r) {
          reactionsHtml += `<span class="reaction-pill">${r.emoji} <span>${r.count}</span></span>`;
        });
        reactionsHtml += `</div>`;
      }

      row.innerHTML = `
        <div class="avatar" style="background:${message.accent || "#5865f2"}">${escapeHtml(
          (message.displayName || "?").slice(0, 1).toUpperCase(),
        )}</div>
        <div class="message__body">
          <div class="message__meta">
            <strong>${escapeHtml(message.displayName || "Unknown")}</strong>
            <span>${time}${edited}</span>
          </div>
          <div class="message__content">${escapeHtml(message.content || "")}</div>
          ${reactionsHtml}
          <div class="message__actions" data-message-id="${message.id}">
            <button class="reaction-btn" data-action="react" data-emoji="👍" title="React">👍</button>
            <button class="reaction-btn" data-action="react" data-emoji="❤️" title="Love">❤️</button>
            <button class="reaction-btn" data-action="react" data-emoji="😂" title="Laugh">😂</button>
            <button class="reaction-btn" data-action="react" data-emoji="😮" title="Wow">😮</button>
            ${isOwn ? `<button class="reaction-btn" data-action="edit" title="Edit">✏️</button>
            <button class="reaction-btn" data-action="delete" title="Delete">🗑️</button>` : ""}
          </div>
        </div>
      `;

      const actionsDiv = row.querySelector(".message__actions");
      actionsDiv.querySelectorAll("button").forEach(function (btn) {
        btn.addEventListener("click", function () {
          const action = btn.getAttribute("data-action");
          if (action === "edit") {
            handleEditMessage(message);
          } else if (action === "delete") {
            handleDeleteMessage(message);
          } else if (action === "react") {
            const emoji = btn.getAttribute("data-emoji");
            handleReaction(message, emoji);
          }
        });
      });

      ui.messageList.append(row);
    });

    ui.messageList.scrollTop = ui.messageList.scrollHeight;
  }

  function rerenderMembers() {
    ui.memberList.innerHTML = "";

    if (state.activeView === "servers") {
      state.members.forEach(function (member) {
        const presence = state.presence[member.id] || { state: member.id === state.auth.uid ? "online" : "offline" };
        const item = document.createElement("div");
        item.className = "member-row";
        item.innerHTML = `
          <div class="avatar" style="background:${member.accent || "#5865f2"}">${escapeHtml(
            (member.displayName || "?").slice(0, 1).toUpperCase(),
          )}</div>
          <div class="member-row__content">
            <div class="member-row__name">${escapeHtml(member.displayName || "Guest")}</div>
            <div class="member-row__status">
              <span class="status-dot status-dot--${presence.state || "offline"}"></span>
              ${escapeHtml(member.role || "member")}
            </div>
          </div>
        `;

        if (isServerOwner() && member.id !== state.auth.uid) {
          item.style.cursor = "pointer";
          item.addEventListener("click", async function () {
            const action = window.prompt(
              `Member: ${member.displayName}\nType "role" to change role, "kick" to remove, or cancel to do nothing.`,
            );
            if (!action) return;

            if (action.trim().toLowerCase() === "kick") {
              handleKickMember(member);
            } else if (/^(owner|moderator|member)$/.test(action.trim())) {
              await firebaseApi.updateMemberRole({
                serverId: state.activeServerId,
                memberId: member.id,
                role: action.trim(),
              });
            }
          });
        }

        ui.memberList.append(item);
      });
      return;
    }

    if (state.activeView === "dms") {
      const accepted = getAcceptedFriends();
      accepted.forEach(function (friend) {
        const presence = state.presence[friend.id] || { state: "offline" };
        const item = document.createElement("div");
        item.className = "member-row";
        item.innerHTML = `
          <div class="avatar" style="background:${friend.accent || "#5865f2"}">${escapeHtml(
            (friend.displayName || "?").slice(0, 1).toUpperCase(),
          )}</div>
          <div class="member-row__content">
            <div class="member-row__name">${escapeHtml(friend.displayName || "Friend")}</div>
            <div class="member-row__status">
              <span class="status-dot status-dot--${presence.state || "offline"}"></span>
              ${escapeHtml(friend.status || "friend")}
            </div>
          </div>
        `;
        ui.memberList.append(item);
      });
      return;
    }

    const empty = document.createElement("div");
    empty.className = "list-empty";
    empty.textContent = "Join or open a conversation to see people here.";
    ui.memberList.append(empty);
  }

  function rerenderTyping() {
    if (state.activeView !== "servers") {
      ui.typingBar.textContent = "";
      return;
    }

    const names = Object.keys(state.typing)
      .filter(function (uid) {
        return uid !== state.auth.uid;
      })
      .map(function (uid) {
        return state.typing[uid] && state.typing[uid].displayName;
      })
      .filter(Boolean);

    if (!names.length) {
      ui.typingBar.textContent = "";
      return;
    }

    ui.typingBar.textContent =
      names.length === 1 ? `${names[0]} is typing...` : `${names.slice(0, 2).join(", ")} are typing...`;
  }

  async function syncPresenceForActiveContext() {
    if (!state.auth || !state.profile) {
      return;
    }

    if (state.activeView === "servers" && state.activeServerId && state.activeChannelId) {
      await firebaseApi.setActiveLocation({
        uid: state.auth.uid,
        serverId: state.activeServerId,
        channelId: state.activeChannelId,
        displayName: state.profile.displayName,
        accent: state.profile.accent,
      });
      return;
    }

    if (state.activeView === "dms" && state.activeDmThreadId) {
      await firebaseApi.setActiveLocation({
        uid: state.auth.uid,
        dmThreadId: state.activeDmThreadId,
        displayName: state.profile.displayName,
        accent: state.profile.accent,
      });
      return;
    }

    await firebaseApi.setActiveLocation({
      uid: state.auth.uid,
      displayName: state.profile.displayName,
      accent: state.profile.accent,
    });
  }

  function appendToolbarButton(label, handler, className) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.textContent = label;
    button.addEventListener("click", handler);
    ui.panelActions.append(button);
  }

  function getActiveServer() {
    return state.servers.find(function (server) {
      return server.id === state.activeServerId;
    });
  }

  function getActiveFriend() {
    return state.friends.find(function (friend) {
      return friend.id === state.activeDmUserId;
    });
  }

  function getAcceptedFriends() {
    return state.friends.filter(function (friend) {
      return friend.status === "accepted";
    });
  }

  function canManageRoles() {
    const server = getActiveServer();
    return Boolean(server && server.membershipRole === "owner");
  }

  function canManageChannels() {
    const server = getActiveServer();
    return Boolean(server && (server.membershipRole === "owner" || server.membershipRole === "moderator"));
  }

  function isServerOwner() {
    const server = getActiveServer();
    return Boolean(server && server.membershipRole === "owner");
  }

  function cleanupSubscriptions(bucket) {
    while (bucket.length) {
      const unsubscribe = bucket.pop();
      if (typeof unsubscribe === "function") {
        unsubscribe();
      }
    }
  }

  function resetState() {
    state.auth = null;
    state.profile = null;
    state.servers = [];
    state.publicServers = [];
    state.friends = [];
    state.channels = [];
    state.members = [];
    state.messages = [];
    state.presence = {};
    state.typing = {};
    state.activeView = "servers";
    state.activeServerId = null;
    state.activeChannelId = null;
    state.activeDmThreadId = null;
    state.activeDmUserId = null;
  }

  function copyShareLink(code) {
    const base = window.location.href.split("?")[0];
    const url = `${base}?share=${encodeURIComponent(code)}`;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).catch(function () {
        window.prompt("Copy this share link", url);
      });
      return;
    }

    window.prompt("Copy this share link", url);
  }

  function paintCurrentAvatar() {
    const avatar = document.querySelector("[data-user-avatar]");
    avatar.style.background = state.profile.accent;
    avatar.textContent = state.profile.displayName.slice(0, 1).toUpperCase();
  }

  function deriveDisplayName(authUser) {
    if (!authUser || !authUser.email) {
      return "";
    }

    return authUser.email.split("@")[0];
  }

  function colorFromUid(uid) {
    const palette = ["#5865f2", "#3ba55d", "#faa61a", "#eb459e", "#00a8fc", "#ed4245"];
    let total = 0;

    for (let index = 0; index < uid.length; index += 1) {
      total += uid.charCodeAt(index);
    }

    return palette[total % palette.length];
  }

  function slugifyChannel(value) {
    const slug = value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32);

    return slug || "new-channel";
  }

  function formatTimestamp(createdAt) {
    if (!createdAt) {
      return "sending...";
    }

    const date =
      typeof createdAt.toDate === "function"
        ? createdAt.toDate()
        : new Date(createdAt.seconds ? createdAt.seconds * 1000 : createdAt);

    return new Intl.DateTimeFormat([], {
      hour: "numeric",
      minute: "2-digit",
      month: "short",
      day: "numeric",
    }).format(date);
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function mapAuthError(error) {
    const code = error && error.code;

    if (code === "auth/user-not-found" || code === "auth/wrong-password" || code === "auth/invalid-login-credentials") {
      return "That username or password is incorrect.";
    }

    if (code === "auth/email-already-in-use") {
      return "That username is already taken.";
    }

    if (code === "auth/weak-password") {
      return "Choose a stronger password with at least 6 characters.";
    }

    if (code === "auth/operation-not-allowed" || code === "auth/configuration-not-found") {
      return "Enable Email/Password in Firebase Authentication -> Sign-in method, then try again.";
    }

    return error && error.message ? error.message : "Authentication failed.";
  }

  window.StaticDiscordApp = {
    bootstrapApp: bootstrapApp,
  };
})();
