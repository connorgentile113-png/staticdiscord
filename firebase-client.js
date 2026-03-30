(function () {
  let auth;
  let db;
  let rtdb;
  let presenceListener = null;

  function connectFirebase(firebaseConfig) {
    if (!window.firebase) {
      throw new Error("Firebase SDK is not loaded.");
    }

    if (!firebase.apps.length) {
      firebase.initializeApp(firebaseConfig);
    }

    auth = firebase.auth();
    db = firebase.firestore();
    rtdb = firebase.database();
  }

  function getSessionUser() {
    return new Promise(function (resolve) {
      const unsubscribe = auth.onAuthStateChanged(function (user) {
        unsubscribe();
        resolve(user || null);
      });
    });
  }

  async function signUpWithPassword(credentials) {
    const email = usernameToEmail(credentials.username);
    const result = await auth.createUserWithEmailAndPassword(email, credentials.password);
    const user = result.user;
    const accent = defaultAccent(user.uid);

    await db.collection("users").doc(user.uid).set(
      {
        displayName: credentials.username,
        usernameLower: normalizeUsername(credentials.username),
        loginEmail: email,
        accent: accent,
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    await ensureStarterWorkspace(user.uid);
    setupPresence(user.uid);
    return user;
  }

  async function signInWithPassword(credentials) {
    const email = usernameToEmail(credentials.username);
    const result = await auth.signInWithEmailAndPassword(email, credentials.password);
    const user = result.user;
    await ensureStarterWorkspace(user.uid);
    setupPresence(user.uid);
    return user;
  }

  async function signOutUser() {
    if (presenceListener) {
      presenceListener.ref.off("value", presenceListener.handler);
      presenceListener = null;
    }

    if (auth.currentUser) {
      const profile = (await fetchUserProfile(auth.currentUser.uid)) || {};
      await rtdb.ref(`status/${auth.currentUser.uid}`).set({
        state: "offline",
        displayName: profile.displayName || "Offline",
        accent: profile.accent || defaultAccent(auth.currentUser.uid),
        lastSeen: firebase.database.ServerValue.TIMESTAMP,
      });
    }

    return auth.signOut();
  }

  async function fetchUserProfile(uid) {
    const userDoc = await db.collection("users").doc(uid).get();
    return userDoc.exists ? userDoc.data() : null;
  }

  async function setProfile(profile) {
    await db.collection("users").doc(profile.uid).set(
      {
        displayName: profile.displayName,
        accent: profile.accent,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    const memberships = await db.collection("users").doc(profile.uid).collection("memberships").get();

    await Promise.all(
      memberships.docs.map(function (membership) {
        return db
          .collection("servers")
          .doc(membership.id)
          .collection("members")
          .doc(profile.uid)
          .set(
            {
              displayName: profile.displayName,
              accent: profile.accent,
              updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
            },
            { merge: true },
          );
      }),
    );
  }

  function listenServers(uid, callback) {
    return db
      .collection("users")
      .doc(uid)
      .collection("memberships")
      .orderBy("joinedAt", "asc")
      .onSnapshot(async function (snapshot) {
        const servers = await Promise.all(
          snapshot.docs.map(async function (membershipDoc) {
            const serverDoc = await db.collection("servers").doc(membershipDoc.id).get();
            if (!serverDoc.exists) {
              return null;
            }

            return Object.assign(
              {
                id: membershipDoc.id,
                membershipRole: membershipDoc.data().role || "member",
              },
              serverDoc.data(),
            );
          }),
        );

        callback(servers.filter(Boolean));
      });
  }

  function listenPublicServers(callback) {
    return db
      .collection("servers")
      .where("visibility", "==", "public")
      .onSnapshot(function (snapshot) {
        callback(
          snapshot.docs.map(function (doc) {
            return Object.assign({ id: doc.id }, doc.data());
          }),
        );
      });
  }

  function listenChannels(serverId, callback) {
    return db
      .collection("servers")
      .doc(serverId)
      .collection("channels")
      .orderBy("createdAt", "asc")
      .onSnapshot(function (snapshot) {
        callback(
          snapshot.docs.map(function (channel) {
            return Object.assign({ id: channel.id }, channel.data());
          }),
        );
      });
  }

  function listenMessages(serverId, channelId, callback) {
    return db
      .collection("servers")
      .doc(serverId)
      .collection("channels")
      .doc(channelId)
      .collection("messages")
      .orderBy("createdAt", "asc")
      .limit(100)
      .onSnapshot(function (snapshot) {
        callback(
          snapshot.docs.map(function (message) {
            return Object.assign({ id: message.id }, message.data());
          }),
        );
      });
  }

  function listenDmMessages(threadId, callback) {
    return db
      .collection("dmThreads")
      .doc(threadId)
      .collection("messages")
      .orderBy("createdAt", "asc")
      .limit(100)
      .onSnapshot(function (snapshot) {
        callback(
          snapshot.docs.map(function (message) {
            return Object.assign({ id: message.id }, message.data());
          }),
        );
      });
  }

  function listenMembers(serverId, callback) {
    return db
      .collection("servers")
      .doc(serverId)
      .collection("members")
      .orderBy("displayName", "asc")
      .onSnapshot(function (snapshot) {
        callback(
          snapshot.docs.map(function (member) {
            return Object.assign({ id: member.id }, member.data());
          }),
        );
      });
  }

  function listenFriends(uid, callback) {
    return db
      .collection("users")
      .doc(uid)
      .collection("friends")
      .orderBy("updatedAt", "desc")
      .onSnapshot(function (snapshot) {
        callback(
          snapshot.docs.map(function (friend) {
            return Object.assign({ id: friend.id }, friend.data());
          }),
        );
      });
  }

  function listenPresence(callback) {
    const statusRef = rtdb.ref("status");
    const handler = function (snapshot) {
      callback(snapshot.val() || {});
    };

    statusRef.on("value", handler);

    return function () {
      statusRef.off("value", handler);
    };
  }

  function listenTyping(serverId, channelId, callback) {
    const typingRef = rtdb.ref(`typing/${serverId}/${channelId}`);
    const handler = function (snapshot) {
      const typing = snapshot.val() || {};
      const freshTyping = {};

      Object.keys(typing).forEach(function (uid) {
        const value = typing[uid];
        if (Date.now() - Number(value.updatedAt || 0) < 5000) {
          freshTyping[uid] = value;
        }
      });

      callback(freshTyping);
    };

    typingRef.on("value", handler);

    return function () {
      typingRef.off("value", handler);
    };
  }

  async function createServer(data) {
    const inviteCode = randomCode();
    const visibility = data.visibility || "private";
    const serverRef = await db.collection("servers").add({
      name: data.name,
      description: data.description || "",
      visibility: visibility,
      ownerId: data.uid,
      iconText: data.name.slice(0, 2).toUpperCase(),
      inviteCode: inviteCode,
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    });

    await Promise.all([
      db.collection("users").doc(data.uid).collection("memberships").doc(serverRef.id).set({
        serverId: serverRef.id,
        joinedAt: firebase.firestore.FieldValue.serverTimestamp(),
        role: "owner",
      }),
      db.collection("servers").doc(serverRef.id).collection("members").doc(data.uid).set({
        displayName: data.displayName,
        accent: data.accent,
        role: "owner",
        joinedAt: firebase.firestore.FieldValue.serverTimestamp(),
      }),
      db.collection("serverInvites").doc(inviteCode).set({
        code: inviteCode,
        serverId: serverRef.id,
        visibility: visibility,
        createdBy: data.uid,
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      }),
    ]);

    await db.collection("servers").doc(serverRef.id).collection("channels").add({
      name: "general",
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      topic: "The default channel",
    });

    return serverRef.id;
  }

  async function updateServerSettings(data) {
    const update = {
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    };

    if (typeof data.name === "string") {
      update.name = data.name;
      update.iconText = data.name.slice(0, 2).toUpperCase();
    }

    if (typeof data.description === "string") {
      update.description = data.description;
    }

    if (typeof data.visibility === "string") {
      update.visibility = data.visibility;
    }

    await db.collection("servers").doc(data.serverId).set(update, { merge: true });

    if (typeof data.visibility === "string") {
      const serverDoc = await db.collection("servers").doc(data.serverId).get();
      const server = serverDoc.data();
      if (server && server.inviteCode) {
        await db.collection("serverInvites").doc(server.inviteCode).set(
          {
            serverId: data.serverId,
            visibility: data.visibility,
            updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
      }
    }
  }

  async function deleteServer(data) {
    const serverDoc = await db.collection("servers").doc(data.serverId).get();
    const server = serverDoc.data() || {};
    if (server.inviteCode) {
      await db.collection("serverInvites").doc(server.inviteCode).delete();
    }
    await db.collection("servers").doc(data.serverId).delete();
  }

  async function deleteChannel(data) {
    const messagesSnap = await db
      .collection("servers")
      .doc(data.serverId)
      .collection("channels")
      .doc(data.channelId)
      .collection("messages")
      .get();

    const batch = db.batch();
    messagesSnap.docs.forEach(function (doc) {
      batch.delete(doc.ref);
    });
    await batch.commit();

    await db.collection("servers").doc(data.serverId).collection("channels").doc(data.channelId).delete();
  }

  async function createPrivateServerWithFriends(data) {
    const serverId = await createServer({
      uid: data.uid,
      displayName: data.displayName,
      accent: data.accent,
      name: data.name,
      description: data.description || "Private group chat",
      visibility: "private",
    });

    const friendIds = Array.from(new Set(data.friendIds || []));
    await Promise.all(
      friendIds.map(async function (friendId) {
        const friendProfile = (await fetchUserProfile(friendId)) || {};
        await Promise.all([
          db.collection("users").doc(friendId).collection("memberships").doc(serverId).set({
            serverId: serverId,
            joinedAt: firebase.firestore.FieldValue.serverTimestamp(),
            role: "member",
          }),
          db.collection("servers").doc(serverId).collection("members").doc(friendId).set({
            displayName: friendProfile.displayName || "Friend",
            accent: friendProfile.accent || defaultAccent(friendId),
            role: "member",
            joinedAt: firebase.firestore.FieldValue.serverTimestamp(),
            invitedBy: data.uid,
          }),
        ]);
      }),
    );

    return serverId;
  }

  async function createChannel(data) {
    const channelRef = await db.collection("servers").doc(data.serverId).collection("channels").add({
      name: data.name,
      createdBy: data.uid,
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    });

    return channelRef.id;
  }

  function sendMessage(data) {
    return db
      .collection("servers")
      .doc(data.serverId)
      .collection("channels")
      .doc(data.channelId)
      .collection("messages")
      .add({
        uid: data.uid,
        displayName: data.displayName,
        accent: data.accent,
        content: data.content,
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      });
  }

  async function editMessage(data) {
    await db
      .collection("servers")
      .doc(data.serverId)
      .collection("channels")
      .doc(data.channelId)
      .collection("messages")
      .doc(data.messageId)
      .set(
        {
          content: data.content,
          editedAt: firebase.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
  }

  async function deleteMessage(data) {
    await db
      .collection("servers")
      .doc(data.serverId)
      .collection("channels")
      .doc(data.channelId)
      .collection("messages")
      .doc(data.messageId)
      .delete();
  }

  async function addReaction(data) {
    const reactionRef = db
      .collection("servers")
      .doc(data.serverId)
      .collection("channels")
      .doc(data.channelId)
      .collection("messages")
      .doc(data.messageId)
      .collection("reactions")
      .doc(data.emoji);

    const doc = await reactionRef.get();
    const count = doc.exists ? (doc.data().count || 0) : 0;

    await reactionRef.set({
      emoji: data.emoji,
      count: count + 1,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    });
  }

  async function removeReaction(data) {
    const reactionRef = db
      .collection("servers")
      .doc(data.serverId)
      .collection("channels")
      .doc(data.channelId)
      .collection("messages")
      .doc(data.messageId)
      .collection("reactions")
      .doc(data.emoji);

    const doc = await reactionRef.get();
    const currentCount = doc.exists ? (doc.data().count || 0) : 0;

    if (currentCount <= 1) {
      await reactionRef.delete();
    } else {
      await reactionRef.set({
        emoji: data.emoji,
        count: currentCount - 1,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
      });
    }
  }

  async function sendDmMessage(data) {
    await db.collection("dmThreads").doc(data.threadId).collection("messages").add({
      uid: data.uid,
      displayName: data.displayName,
      accent: data.accent,
      content: data.content,
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    });

    const threadDoc = await db.collection("dmThreads").doc(data.threadId).get();
    const thread = threadDoc.data() || {};
    const memberIds = thread.memberIds || [];
    await Promise.all(
      memberIds.map(function (memberId) {
        const otherId = memberIds.find(function (id) {
          return id !== memberId;
        });

        return db
          .collection("users")
          .doc(memberId)
          .collection("friends")
          .doc(otherId)
          .set(
            {
              updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
            },
            { merge: true },
          );
      }),
    );
  }

  async function editDmMessage(data) {
    await db
      .collection("dmThreads")
      .doc(data.threadId)
      .collection("messages")
      .doc(data.messageId)
      .set(
        {
          content: data.content,
          editedAt: firebase.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
  }

  async function deleteDmMessage(data) {
    await db
      .collection("dmThreads")
      .doc(data.threadId)
      .collection("messages")
      .doc(data.messageId)
      .delete();
  }

  async function createFriendRequest(data) {
    const username = normalizeUsername(data.friendUsername);
    const targetSnapshot = await db.collection("users").where("usernameLower", "==", username).limit(1).get();

    if (targetSnapshot.empty) {
      throw new Error("No user found with that username.");
    }

    const targetDoc = targetSnapshot.docs[0];
    const targetId = targetDoc.id;
    const targetProfile = targetDoc.data();

    if (targetId === data.uid) {
      throw new Error("You cannot friend yourself.");
    }

    const existing = await db.collection("users").doc(data.uid).collection("friends").doc(targetId).get();
    if (existing.exists) {
      throw new Error("You already have a relationship with that user.");
    }

    const currentProfile = (await fetchUserProfile(data.uid)) || {};

    await Promise.all([
      db.collection("users").doc(data.uid).collection("friends").doc(targetId).set({
        status: "outgoing",
        displayName: targetProfile.displayName || data.friendUsername,
        accent: targetProfile.accent || defaultAccent(targetId),
        usernameLower: targetProfile.usernameLower || username,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
      }),
      db.collection("users").doc(targetId).collection("friends").doc(data.uid).set({
        status: "incoming",
        displayName: currentProfile.displayName || "New friend",
        accent: currentProfile.accent || defaultAccent(data.uid),
        usernameLower: currentProfile.usernameLower || "",
        updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
      }),
    ]);
  }

  async function acceptFriendRequest(data) {
    const threadId = await ensureDmThread(data.uid, data.friendUid);
    const myProfile = (await fetchUserProfile(data.uid)) || {};
    const friendProfile = (await fetchUserProfile(data.friendUid)) || {};

    await Promise.all([
      db.collection("users").doc(data.uid).collection("friends").doc(data.friendUid).set(
        {
          status: "accepted",
          dmThreadId: threadId,
          displayName: friendProfile.displayName || "Friend",
          accent: friendProfile.accent || defaultAccent(data.friendUid),
          usernameLower: friendProfile.usernameLower || "",
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true },
      ),
      db.collection("users").doc(data.friendUid).collection("friends").doc(data.uid).set(
        {
          status: "accepted",
          dmThreadId: threadId,
          displayName: myProfile.displayName || "Friend",
          accent: myProfile.accent || defaultAccent(data.uid),
          usernameLower: myProfile.usernameLower || "",
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true },
      ),
    ]);

    return threadId;
  }

  async function declineFriendRequest(data) {
    await Promise.all([
      db.collection("users").doc(data.uid).collection("friends").doc(data.friendUid).delete(),
      db.collection("users").doc(data.friendUid).collection("friends").doc(data.uid).delete(),
    ]);
  }

  async function updateMemberRole(data) {
    await Promise.all([
      db.collection("servers").doc(data.serverId).collection("members").doc(data.memberId).set(
        {
          role: data.role,
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true },
      ),
      db.collection("users").doc(data.memberId).collection("memberships").doc(data.serverId).set(
        {
          role: data.role,
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true },
      ),
    ]);
  }

  async function removeMember(data) {
    await Promise.all([
      db.collection("servers").doc(data.serverId).collection("members").doc(data.memberId).delete(),
      db.collection("users").doc(data.memberId).collection("memberships").doc(data.serverId).delete(),
    ]);
  }

  async function leaveServer(data) {
    await Promise.all([
      db.collection("servers").doc(data.serverId).collection("members").doc(data.uid).delete(),
      db.collection("users").doc(data.uid).collection("memberships").doc(data.serverId).delete(),
    ]);
  }

  async function joinPublicServer(data) {
    await Promise.all([
      db.collection("users").doc(data.uid).collection("memberships").doc(data.serverId).set(
        {
          serverId: data.serverId,
          joinedAt: firebase.firestore.FieldValue.serverTimestamp(),
          role: "member",
        },
        { merge: true },
      ),
      db.collection("servers").doc(data.serverId).collection("members").doc(data.uid).set(
        {
          displayName: data.displayName,
          accent: data.accent,
          role: "member",
          joinedAt: firebase.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true },
      ),
    ]);
  }

  async function joinServerByInvite(data) {
    const inviteDoc = await db.collection("serverInvites").doc(data.code).get();
    if (!inviteDoc.exists) {
      throw new Error("That share link is invalid.");
    }

    const invite = inviteDoc.data();
    await Promise.all([
      db.collection("users").doc(data.uid).collection("memberships").doc(invite.serverId).set(
        {
          serverId: invite.serverId,
          joinedAt: firebase.firestore.FieldValue.serverTimestamp(),
          role: "member",
        },
        { merge: true },
      ),
      db.collection("servers").doc(invite.serverId).collection("members").doc(data.uid).set(
        {
          displayName: data.displayName,
          accent: data.accent,
          role: "member",
          joinedAt: firebase.firestore.FieldValue.serverTimestamp(),
          inviteCode: data.code,
        },
        { merge: true },
      ),
    ]);

    return invite.serverId;
  }

  function setActiveLocation(data) {
    return rtdb.ref(`status/${data.uid}`).set({
      state: "online",
      displayName: data.displayName,
      accent: data.accent,
      serverId: data.serverId || null,
      channelId: data.channelId || null,
      dmThreadId: data.dmThreadId || null,
      lastSeen: firebase.database.ServerValue.TIMESTAMP,
    });
  }

  function setTypingState(data) {
    return rtdb.ref(`typing/${data.serverId}/${data.channelId}/${data.uid}`).set({
      displayName: data.displayName,
      updatedAt: Date.now(),
    });
  }

  function stopTypingState(serverId, channelId, uid) {
    return rtdb.ref(`typing/${serverId}/${channelId}/${uid}`).remove();
  }

  async function ensureStarterWorkspace(uid) {
    const memberships = await db.collection("users").doc(uid).collection("memberships").get();
    if (!memberships.empty) {
      return;
    }

    const profile = await fetchUserProfile(uid);
    await createServer({
      uid: uid,
      displayName: (profile && profile.displayName) || `Guest ${uid.slice(0, 4)}`,
      accent: (profile && profile.accent) || defaultAccent(uid),
      name: "Static Discord",
      description: "A starter space for your account",
      visibility: "private",
    });

    const membershipDocs = await db.collection("users").doc(uid).collection("memberships").get();
    const firstServer = membershipDocs.docs[0];
    if (!firstServer) {
      return;
    }

    const welcomeChannelDocs = await db.collection("servers").doc(firstServer.id).collection("channels").get();
    const welcomeChannel = welcomeChannelDocs.docs[0];
    if (!welcomeChannel) {
      return;
    }

    await db
      .collection("servers")
      .doc(firstServer.id)
      .collection("channels")
      .doc(welcomeChannel.id)
      .collection("messages")
      .add({
        uid: uid,
        displayName: "Static Discord",
        accent: "#5865f2",
        content:
          "Welcome in. Use Discover to browse public servers, DMs to add friends, and share links with ?share=inviteCode.",
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      });
  }

  function setupPresence(uid) {
    if (presenceListener) {
      presenceListener.ref.off("value", presenceListener.handler);
    }

    const connectedRef = rtdb.ref(".info/connected");
    const handler = async function (snapshot) {
      if (snapshot.val() !== true) {
        return;
      }

      const profile = (await fetchUserProfile(uid)) || {};
      const statusRef = rtdb.ref(`status/${uid}`);

      await statusRef.onDisconnect().set({
        state: "offline",
        displayName: profile.displayName || `Guest ${uid.slice(0, 4)}`,
        accent: profile.accent || defaultAccent(uid),
        lastSeen: firebase.database.ServerValue.TIMESTAMP,
      });

      await statusRef.set({
        state: "online",
        displayName: profile.displayName || `Guest ${uid.slice(0, 4)}`,
        accent: profile.accent || defaultAccent(uid),
        lastSeen: firebase.database.ServerValue.TIMESTAMP,
      });
    };

    connectedRef.on("value", handler);
    presenceListener = {
      ref: connectedRef,
      handler: handler,
    };
  }

  async function ensureDmThread(uid, friendUid) {
    const existing = await db.collection("users").doc(uid).collection("friends").doc(friendUid).get();
    const existingData = existing.exists ? existing.data() : null;
    if (existingData && existingData.dmThreadId) {
      return existingData.dmThreadId;
    }

    const threadRef = await db.collection("dmThreads").add({
      memberIds: [uid, friendUid],
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    });

    return threadRef.id;
  }

  function normalizeUsername(username) {
    return String(username || "").trim().toLowerCase();
  }

  function usernameToEmail(username) {
    return `${normalizeUsername(username)}@staticdiscord.local`;
  }

  function defaultAccent(uid) {
    const palette = ["#5865f2", "#57f287", "#fee75c", "#eb459e", "#00a8fc", "#ed4245"];
    let score = 0;

    for (let index = 0; index < uid.length; index += 1) {
      score += uid.charCodeAt(index);
    }

    return palette[score % palette.length];
  }

  function randomCode() {
    return Math.random().toString(36).slice(2, 10);
  }

  window.StaticDiscordFirebase = {
    connectFirebase: connectFirebase,
    getSessionUser: getSessionUser,
    signUpWithPassword: signUpWithPassword,
    signInWithPassword: signInWithPassword,
    signOutUser: signOutUser,
    fetchUserProfile: fetchUserProfile,
    setProfile: setProfile,
    listenServers: listenServers,
    listenPublicServers: listenPublicServers,
    listenChannels: listenChannels,
    listenMessages: listenMessages,
    listenDmMessages: listenDmMessages,
    listenMembers: listenMembers,
    listenFriends: listenFriends,
    listenPresence: listenPresence,
    listenTyping: listenTyping,
    createServer: createServer,
    updateServerSettings: updateServerSettings,
    deleteServer: deleteServer,
    deleteChannel: deleteChannel,
    createPrivateServerWithFriends: createPrivateServerWithFriends,
    createChannel: createChannel,
    sendMessage: sendMessage,
    editMessage: editMessage,
    deleteMessage: deleteMessage,
    addReaction: addReaction,
    removeReaction: removeReaction,
    sendDmMessage: sendDmMessage,
    editDmMessage: editDmMessage,
    deleteDmMessage: deleteDmMessage,
    createFriendRequest: createFriendRequest,
    acceptFriendRequest: acceptFriendRequest,
    declineFriendRequest: declineFriendRequest,
    updateMemberRole: updateMemberRole,
    removeMember: removeMember,
    leaveServer: leaveServer,
    joinPublicServer: joinPublicServer,
    joinServerByInvite: joinServerByInvite,
    setActiveLocation: setActiveLocation,
    setTypingState: setTypingState,
    stopTypingState: stopTypingState,
  };
})();
