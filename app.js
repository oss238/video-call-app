/* =========================================================
   CALL APP - app.js
   =========================================================
   
   Features:
   - PeerJS voice calling
   - Automatic reconnection attempts
   - Microphone handling
   - Basic browser voice processing
   - Voice sample saving
   - Profile/avatar saving
   - Mute
   - Call timer
   - Call status monitoring
   - Voice mode selection
   
   ========================================================= */


"use strict";


/* =========================================================
   SETTINGS
   ========================================================= */

const ADMIN_PASSWORD = "CHANGE-ME-1234";

const MAX_RECONNECT_ATTEMPTS = 12;

const RECONNECT_DELAY = 2000;


/* =========================================================
   GLOBAL VARIABLES
   ========================================================= */

let peer = null;

let currentCall = null;

let rawLocalStream = null;

let localStream = null;

let audioContext = null;

let sourceNode = null;

let processorNode = null;

let gainNode = null;

let compressorNode = null;

let destinationNode = null;

let analyserNode = null;

let meterAnimation = null;

let voiceMode = "normal";

let isMuted = false;

let callStartTime = null;

let timerInterval = null;

let currentRoomCode = null;

let reconnectAttempts = 0;

let reconnectTimer = null;

let intentionallyClosed = false;

let db = null;

let selectedVoiceId = null;


/* =========================================================
   DEFAULT AVATAR
   ========================================================= */

const DEFAULT_AVATAR =
  "data:image/svg+xml;charset=UTF-8," +
  encodeURIComponent(`
    <svg xmlns="http://www.w3.org/2000/svg"
         width="300"
         height="300"
         viewBox="0 0 300 300">

      <rect
        width="300"
        height="300"
        fill="#333"
      />

      <circle
        cx="150"
        cy="115"
        r="60"
        fill="#777"
      />

      <path
        d="M60 270c15-65 55-90 90-90s75 25 90 90"
        fill="#777"
      />

    </svg>
  `);


/* =========================================================
   SCREEN SYSTEM
   ========================================================= */

function showScreen(id) {

  document
    .querySelectorAll(".screen")
    .forEach(screen => {
      screen.classList.remove("active");
    });

  const screen =
    document.getElementById(id);

  if (screen) {
    screen.classList.add("active");
  }
}


/* =========================================================
   STATUS HELPERS
   ========================================================= */

function setElementText(id, text) {

  const element =
    document.getElementById(id);

  if (element) {
    element.textContent = text;
  }
}


function setCallConnectionState(state, text) {

  const indicator =
    document.getElementById(
      "connectionIndicator"
    );

  const status =
    document.getElementById(
      "callStatus"
    );

  if (indicator) {

    indicator.classList.remove(
      "connected",
      "warning",
      "error"
    );

    if (state === "connected") {
      indicator.classList.add("connected");
    }

    if (state === "warning") {
      indicator.classList.add("warning");
    }

    if (state === "error") {
      indicator.classList.add("error");
    }
  }

  if (status) {
    status.textContent = text;
  }
}


/* =========================================================
   PROFILE
   ========================================================= */

function loadProfile() {

  const name =
    localStorage.getItem(
      "callAppProfileName"
    ) || "Admin";

  const avatar =
    localStorage.getItem(
      "callAppAvatar"
    ) || DEFAULT_AVATAR;


  const profileName =
    document.getElementById(
      "profileNameInput"
    );

  if (profileName) {
    profileName.value = name;
  }


  const adminAvatar =
    document.getElementById(
      "adminAvatarPreview"
    );

  if (adminAvatar) {
    adminAvatar.src = avatar;
  }


  const callAvatar =
    document.getElementById(
      "callAvatar"
    );

  if (callAvatar) {
    callAvatar.src = avatar;
  }


  const callName =
    document.getElementById(
      "callName"
    );

  if (callName) {
    callName.textContent = name;
  }
}


function saveProfile() {

  const input =
    document.getElementById(
      "profileNameInput"
    );

  const name =
    input &&
    input.value.trim()
      ? input.value.trim()
      : "Admin";


  localStorage.setItem(
    "callAppProfileName",
    name
  );


  setElementText(
    "profileStatus",
    "Profile saved."
  );


  loadProfile();
}


/* =========================================================
   AVATAR
   ========================================================= */

function setupAvatarInput() {

  const input =
    document.getElementById(
      "avatarInput"
    );

  if (!input) {
    return;
  }


  input.addEventListener(
    "change",
    function () {

      const file =
        this.files &&
        this.files[0];

      if (!file) {
        return;
      }


      if (!file.type.startsWith("image/")) {

        setElementText(
          "profileStatus",
          "Please select an image."
        );

        return;
      }


      const reader =
        new FileReader();


      reader.onload =
        function (event) {

          const image =
            event.target.result;


          localStorage.setItem(
            "callAppAvatar",
            image
          );


          const preview =
            document.getElementById(
              "adminAvatarPreview"
            );

          if (preview) {
            preview.src = image;
          }


          const callAvatar =
            document.getElementById(
              "callAvatar"
            );

          if (callAvatar) {
            callAvatar.src = image;
          }


          setElementText(
            "profileStatus",
            "Avatar selected. Click Save Profile."
          );
        };


      reader.onerror =
        function () {

          setElementText(
            "profileStatus",
            "Could not read image."
          );
        };


      reader.readAsDataURL(file);
    }
  );
}


/* =========================================================
   ADMIN LOGIN
   ========================================================= */

function adminLogin() {

  const passwordInput =
    document.getElementById(
      "adminPasswordInput"
    );

  const password =
    passwordInput
      ? passwordInput.value
      : "";


  if (password !== ADMIN_PASSWORD) {

    setElementText(
      "adminLoginStatus",
      "Wrong admin password."
    );

    return;
  }


  setElementText(
    "adminLoginStatus",
    "Admin access granted."
  );


  loadProfile();

  loadVoiceList();

  showScreen("adminScreen");
}


function adminLogout() {

  intentionallyClosed = true;

  stopCurrentCall();

  destroyPeer();

  showScreen("landingScreen");
}


/* =========================================================
   MICROPHONE
   ========================================================= */

async function getRawMicrophone() {

  if (rawLocalStream) {

    const tracks =
      rawLocalStream.getAudioTracks();

    if (
      tracks.length &&
      tracks.some(track => track.readyState === "live")
    ) {
      return rawLocalStream;
    }

    rawLocalStream = null;
  }


  if (
    !navigator.mediaDevices ||
    !navigator.mediaDevices.getUserMedia
  ) {

    throw new Error(
      "Microphone access is not supported by this browser."
    );
  }


  rawLocalStream =
    await navigator.mediaDevices.getUserMedia({

      audio: {

        echoCancellation: true,

        noiseSuppression: true,

        autoGainControl: true,

        channelCount: 1

      },

      video: false
    });


  rawLocalStream
    .getAudioTracks()
    .forEach(track => {

      track.enabled = true;

    });


  return rawLocalStream;
}


/* =========================================================
   BASIC VOICE PROCESSOR
   =========================================================

   IMPORTANT:

   This is NOT an AI voice-conversion model.

   It is a real browser audio-processing chain.

   Microphone
       ↓
   Gain
       ↓
   Compressor
       ↓
   Optional tone processing
       ↓
   Destination
       ↓
   PeerJS

   This gives us a working foundation that we can
   replace later with an actual voice-conversion engine.
   ========================================================= */

async function createProcessedMicrophone() {

  const rawStream =
    await getRawMicrophone();


  if (!audioContext) {

    const AudioContextClass =
      window.AudioContext ||
      window.webkitAudioContext;


    if (!AudioContextClass) {

      throw new Error(
        "Web Audio is not supported by this browser."
      );
    }


    audioContext =
      new AudioContextClass();
  }


  if (
    audioContext.state === "suspended"
  ) {

    try {
      await audioContext.resume();
    } catch (error) {
      console.warn(
        "AudioContext resume failed:",
        error
      );
    }
  }


  cleanupAudioNodes();


  sourceNode =
    audioContext.createMediaStreamSource(
      rawStream
    );


  gainNode =
    audioContext.createGain();


  compressorNode =
    audioContext.createDynamicsCompressor();


  analyserNode =
    audioContext.createAnalyser();


  destinationNode =
    audioContext.createMediaStreamDestination();


  /*
    Basic clean voice settings.
  */

  gainNode.gain.value = 1.0;


  compressorNode.threshold.value = -24;

  compressorNode.knee.value = 18;

  compressorNode.ratio.value = 3;

  compressorNode.attack.value = 0.003;

  compressorNode.release.value = 0.25;


  analyserNode.fftSize = 256;


  /*
    Build chain.
  */

  sourceNode.connect(gainNode);

  gainNode.connect(compressorNode);

  compressorNode.connect(analyserNode);

  analyserNode.connect(destinationNode);


  /*
    Start visual microphone meter.
  */

  startVoiceMeter();


  /*
    Return the processed stream.
  */

  localStream =
    destinationNode.stream;


  /*
    Keep the same track enabled/disabled
    state as the raw microphone.
  */

  const processedTrack =
    localStream.getAudioTracks()[0];

  const rawTrack =
    rawStream.getAudioTracks()[0];


  if (processedTrack && rawTrack) {

    processedTrack.enabled =
      rawTrack.enabled;
  }


  return localStream;
}


/* =========================================================
   GET CALL STREAM
   ========================================================= */

async function getCallStream() {

  if (voiceMode === "processed") {

    try {

      setElementText(
        "voiceProcessorStatus",
        "Starting voice processor..."
      );


      const stream =
        await createProcessedMicrophone();


      setElementText(
        "voiceProcessorStatus",
        "Voice processing ACTIVE."
      );


      return stream;

    } catch (error) {

      console.error(
        "Voice processor failed:",
        error
      );


      setElementText(
        "voiceProcessorStatus",
        "Processor unavailable. Using normal microphone."
      );


      /*
        Don't kill the call because the
        experimental processor failed.
      */

      return await getRawMicrophone();
    }
  }


  localStream =
    await getRawMicrophone();


  setElementText(
    "voiceProcessorStatus",
    "Normal microphone mode."
  );


  return localStream;
}


/* =========================================================
   AUDIO NODE CLEANUP
   ========================================================= */

function cleanupAudioNodes() {

  try {

    if (sourceNode) {
      sourceNode.disconnect();
    }

  } catch (error) {}


  try {

    if (gainNode) {
      gainNode.disconnect();
    }

  } catch (error) {}


  try {

    if (compressorNode) {
      compressorNode.disconnect();
    }

  } catch (error) {}


  try {

    if (analyserNode) {
      analyserNode.disconnect();
    }

  } catch (error) {}


  sourceNode = null;

  gainNode = null;

  compressorNode = null;

  analyserNode = null;

  destinationNode = null;
}


/* =========================================================
   VOICE MODE
   ========================================================= */

function setVoiceMode(mode) {

  if (
    mode !== "normal" &&
    mode !== "processed"
  ) {
    mode = "normal";
  }


  voiceMode = mode;


  const normalButton =
    document.getElementById(
      "voiceNormalButton"
    );

  const processedButton =
    document.getElementById(
      "voiceProcessedButton"
    );


  if (normalButton) {

    normalButton.classList.toggle(
      "selected",
      mode === "normal"
    );
  }


  if (processedButton) {

    processedButton.classList.toggle(
      "selected",
      mode === "processed"
    );
  }


  const message =
    mode === "processed"
      ? "Basic voice processing will be used for the next call."
      : "Normal microphone will be used.";


  setElementText(
    "voiceProcessorStatus",
    message
  );


  setElementText(
    "activeVoiceStatus",
    mode === "processed"
      ? "Voice processing: Basic"
      : "Voice processing: Normal"
  );
}


/* =========================================================
   VOICE METER
   ========================================================= */

function startVoiceMeter() {

  stopVoiceMeter();


  if (!analyserNode) {
    return;
  }


  const data =
    new Uint8Array(
      analyserNode.fftSize
    );


  function updateMeter() {

    if (!analyserNode) {
      return;
    }


    analyserNode.getByteTimeDomainData(
      data
    );


    let sum = 0;


    for (
      let i = 0;
      i < data.length;
      i++
    ) {

      const value =
        (data[i] - 128) / 128;

      sum += value * value;
    }


    const rms =
      Math.sqrt(
        sum / data.length
      );


    let percentage =
      Math.min(
        100,
        Math.round(rms * 250)
      );


    const meter =
      document.getElementById(
        "voiceMeter"
      );


    if (meter) {

      meter.style.width =
        percentage + "%";
    }


    meterAnimation =
      requestAnimationFrame(
        updateMeter
      );
  }


  updateMeter();
}


function stopVoiceMeter() {

  if (meterAnimation) {

    cancelAnimationFrame(
      meterAnimation
    );

    meterAnimation = null;
  }


  const meter =
    document.getElementById(
      "voiceMeter"
    );


  if (meter) {
    meter.style.width = "0%";
  }
}


/* =========================================================
   PEER CREATION
   ========================================================= */

function createPeer() {

  intentionallyClosed = false;

  reconnectAttempts = 0;


  if (peer) {

    try {
      peer.destroy();
    } catch (error) {}

    peer = null;
  }


  /*
    PeerJS uses its signaling server.

    The important part here is the ICE configuration.

    STUN helps discover public network addresses.

    TURN is needed for networks where direct
    peer-to-peer connection is impossible.

    The public STUN servers below are useful for testing.

    A production TURN server should eventually be added.
  */

  peer =
    new Peer({

      debug: 1,

      config: {

        iceServers: [

          {
            urls: [
              "stun:stun.l.google.com:19302",
              "stun:stun1.l.google.com:19302"
            ]
          }

        ],

        iceCandidatePoolSize: 10
      }
    });


  attachPeerEvents();


  return peer;
}


/* =========================================================
   PEER EVENTS
   ========================================================= */

function attachPeerEvents() {

  if (!peer) {
    return;
  }


  peer.on(
    "open",
    function (id) {

      reconnectAttempts = 0;

      currentRoomCode = id;


      console.log(
        "Peer opened:",
        id
      );


      const roomDisplay =
        document.getElementById(
          "roomCodeDisplay"
        );


      if (roomDisplay) {
        roomDisplay.textContent = id;
      }


      const roomBox =
        document.getElementById(
          "roomBox"
        );


      if (roomBox) {
        roomBox.classList.remove(
          "hidden"
        );
      }


      setElementText(
        "roomStatus",
        "Room is ACTIVE. Waiting for the other person..."
      );


      setCallConnectionState(
        "connected",
        "Ready"
      );
    }
  );


  peer.on(
    "call",
    async function (call) {

      console.log(
        "Incoming call:",
        call
      );


      await answerIncomingCall(
        call
      );
    }
  );


  peer.on(
    "disconnected",
    function () {

      console.warn(
        "Peer signaling connection disconnected."
      );


      setElementText(
        "roomStatus",
        "Connection lost. Reconnecting..."
      );


      setCallConnectionState(
        "warning",
        "Reconnecting..."
      );


      schedulePeerReconnect();
    }
  );


  peer.on(
    "close",
    function () {

      console.warn(
        "Peer connection closed."
      );


      if (!intentionallyClosed) {

        setCallConnectionState(
          "warning",
          "Connection closed. Reconnecting..."
        );


        schedulePeerReconnect();
      }
    }
  );


  peer.on(
    "error",
    function (error) {

      console.error(
        "Peer error:",
        error
      );


      handlePeerError(
        error
      );
    }
  );
}


/* =========================================================
   PEER ERROR HANDLER
   ========================================================= */

function handlePeerError(error) {

  const type =
    error &&
    error.type
      ? error.type
      : "unknown";


  console.error(
    "Peer error type:",
    type
  );


  if (
    type === "network" ||
    type === "server-error" ||
    type === "socket-error" ||
    type === "socket-closed"
  ) {

    setElementText(
      "roomStatus",
      "Network problem. Trying to reconnect..."
    );


    setCallConnectionState(
      "warning",
      "Network problem — reconnecting..."
    );


    schedulePeerReconnect();

    return;
  }


  if (type === "peer-unavailable") {

    setElementText(
      "joinStatus",
      "Room not found or the host is offline."
    );

    return;
  }


  if (type === "unavailable-id") {

    setElementText(
      "roomStatus",
      "Room ID unavailable. Creating a new connection..."
    );


    schedulePeerReconnect();

    return;
  }


  setElementText(
    "roomStatus",
    "Connection error: " + type
  );


  setElementText(
    "joinStatus",
    "Connection error: " + type
  );
}


/* =========================================================
   PEER RECONNECT
   ========================================================= */

function schedulePeerReconnect() {

  if (intentionallyClosed) {
    return;
  }


  if (reconnectTimer) {
    return;
  }


  if (
    reconnectAttempts >=
    MAX_RECONNECT_ATTEMPTS
  ) {

    setCallConnectionState(
      "error",
      "Unable to reconnect."
    );


    setElementText(
      "roomStatus",
      "Unable to reconnect. Please create the room again."
    );


    return;
  }


  reconnectAttempts++;


  const delay =
    RECONNECT_DELAY *
    Math.min(
      reconnectAttempts,
      5
    );


  console.log(
    "Reconnect attempt:",
    reconnectAttempts,
    "in",
    delay,
    "ms"
  );


  reconnectTimer =
    setTimeout(
      function () {

        reconnectTimer = null;


        if (intentionallyClosed) {
          return;
        }


        try {

          if (
            peer &&
            !peer.destroyed
          ) {

            peer.reconnect();

          } else {

            createPeer();
          }

        } catch (error) {

          console.error(
            "Reconnect failed:",
            error
          );


          createPeer();
        }


        /*
          If reconnect doesn't recover quickly,
          try again.
        */

        setTimeout(
          function () {

            if (
              !intentionallyClosed &&
              peer &&
              peer.disconnected
            ) {

              schedulePeerReconnect();
            }

          },
          delay + 1000
        );

      },
      delay
    );
}


/* =========================================================
   DESTROY PEER
   ========================================================= */

function destroyPeer() {

  if (reconnectTimer) {

    clearTimeout(
      reconnectTimer
    );

    reconnectTimer = null;
  }


  if (!peer) {
    return;
  }


  try {
    peer.destroy();
  } catch (error) {}


  peer = null;
}


/* =========================================================
   CREATE ROOM
   ========================================================= */

async function createRoom() {

  const button =
    document.getElementById(
      "createRoomButton"
    );


  if (button) {
    button.disabled = true;
  }


  intentionallyClosed = false;


  setElementText(
    "roomStatus",
    "Creating room..."
  );


  try {

    /*
      Ask for microphone permission before
      advertising the room as ready.
    */

    await getCallStream();


  } catch (error) {

    console.error(
      "Microphone error:",
      error
    );


    setElementText(
      "roomStatus",
      "Microphone error: " +
      error.message
    );


    if (button) {
      button.disabled = false;
    }


    return;
  }


  destroyPeer();


  createPeer();


  /*
    createPeer() will trigger "open".
  */

  if (button) {

    setTimeout(
      function () {
        button.disabled = false;
      },
      1000
    );
  }
}


/* =========================================================
   JOIN ROOM
   ========================================================= */

async function joinRoom() {

  const input =
    document.getElementById(
      "roomCodeInput"
    );


  const status =
    document.getElementById(
      "joinStatus"
    );


  const code =
    input
      ? input.value.trim()
      : "";


  if (!code) {

    if (status) {
      status.textContent =
        "Enter a room code.";
    }

    return;
  }


  if (status) {
    status.textContent =
      "Requesting microphone...";
  }


  intentionallyClosed = false;


  try {

    const stream =
      await getCallStream();


    destroyPeer();


    if (status) {
      status.textContent =
        "Connecting to room...";
    }


    peer =
      createPeer();


    peer.once(
      "open",
      function () {

        if (!peer) {
          return;
        }


        if (status) {
          status.textContent =
            "Calling...";
        }


        const call =
          peer.call(
            code,
            stream
          );


        if (!call) {

          if (status) {
            status.textContent =
              "Could not create call.";
          }

          return;
        }


        currentCall = call;

        setupCallEvents(
          call
        );
      }
    );


  } catch (error) {

    console.error(
      "Join error:",
      error
    );


    if (status) {

      status.textContent =
        "Microphone error: " +
        error.message;
    }
  }
}


/* =========================================================
   ANSWER INCOMING CALL
   ========================================================= */

async function answerIncomingCall(call) {

  try {

    setElementText(
      "roomStatus",
      "Incoming call..."
    );


    setCallConnectionState(
      "warning",
      "Incoming call..."
    );


    const stream =
      await getCallStream();


    call.answer(
      stream
    );


    currentCall = call;


    setupCallEvents(
      call
    );


  } catch (error) {

    console.error(
      "Could not answer call:",
      error
    );


    try {
      call.close();
    } catch (e) {}


    setElementText(
      "roomStatus",
      "Microphone error: " +
      error.message
    );


    setCallConnectionState(
      "error",
      "Microphone error"
    );
  }
}


/* =========================================================
   CALL EVENTS
   ========================================================= */

function setupCallEvents(call) {

  if (!call) {
    return;
  }


  /*
    Remote audio stream.
  */

  call.on(
    "stream",
    function (remoteStream) {

      console.log(
        "Remote stream received."
      );


      const audio =
        document.getElementById(
          "remoteAudio"
        );


      if (!audio) {
        return;
      }


      audio.srcObject =
        remoteStream;


      audio.muted = false;

      audio.volume = 1;


      showScreen(
        "callScreen"
      );


      loadProfile();


      setCallConnectionState(
        "connected",
        "Connected"
      );


      setElementText(
        "roomStatus",
        "Connected to caller."
      );


      startCallTimer();


      /*
        Try to start playback.
      */

      audio
        .play()
        .then(
          function () {

            const button =
              document.getElementById(
                "soundButton"
              );


            if (button) {

              button.classList.add(
                "hidden"
              );
            }
          }
        )
        .catch(
          function (error) {

            console.warn(
              "Autoplay blocked:",
              error
            );


            const button =
              document.getElementById(
                "soundButton"
              );


            if (button) {

              button.classList.remove(
                "hidden"
              );
            }
          }
        );
    }
  );


  /*
    Call closed.
  */

  call.on(
    "close",
    function () {

      console.log(
        "Call closed."
      );


      if (
        currentCall === call
      ) {
        currentCall = null;
      }


      stopCallTimer();


      setCallConnectionState(
        "warning",
        "Call ended."
      );


      /*
        Don't automatically reconnect the actual
        call after the user presses End Call.
      */

      if (!intentionallyClosed) {

        setElementText(
          "roomStatus",
          "Call ended."
        );
      }
    }
  );


  /*
    Call error.
  */

  call.on(
    "error",
    function (error) {

      console.error(
        "Call error:",
        error
      );


      setCallConnectionState(
        "error",
        "Call connection error."
      );


      setElementText(
        "roomStatus",
        "Call error. Trying to recover..."
      );


      /*
        If the call drops because of a temporary
        network problem, don't destroy the entire
        PeerJS room immediately.
      */

      if (
        !intentionallyClosed
      ) {

        attemptCallRecovery(
          call
        );
      }
    }
  );


  /*
    Some browsers/network conditions can cause
    ICE state changes on the underlying connection.
  */

  attachConnectionMonitoring(
    call
  );
}


/* =========================================================
   CONNECTION MONITORING
   ========================================================= */

function attachConnectionMonitoring(call) {

  /*
    PeerJS exposes the underlying RTCPeerConnection
    through call.peerConnection in current versions.

    We don't depend on it being available, but when it is,
    we monitor ICE state.
  */

  const pc =
    call &&
    call.peerConnection;


  if (!pc) {
    return;
  }


  pc.addEventListener(
    "iceconnectionstatechange",
    function () {

      const state =
        pc.iceConnectionState;


      console.log(
        "ICE state:",
        state
      );


      if (
        state === "connected" ||
        state === "completed"
      ) {

        setCallConnectionState(
          "connected",
          "Connected"
        );

        return;
      }


      if (
        state === "checking"
      ) {

        setCallConnectionState(
          "warning",
          "Connecting..."
        );

        return;
      }


      if (
        state === "disconnected"
      ) {

        setCallConnectionState(
          "warning",
          "Connection interrupted. Recovering..."
        );


        /*
          Give ICE a little time to recover itself.
        */

        setTimeout(
          function () {

            if (
              pc.iceConnectionState ===
              "disconnected"
            ) {

              try {
                pc.restartIce();
              } catch (error) {

                console.warn(
                  "ICE restart unavailable:",
                  error
                );
              }
            }

          },
          1500
        );


        return;
      }


      if (
        state === "failed"
      ) {

        setCallConnectionState(
          "error",
          "Connection failed. Trying to recover..."
        );


        try {
          pc.restartIce();
        } catch (error) {

          console.warn(
            "Could not restart ICE:",
            error
          );
        }


        attemptCallRecovery(
          call
        );


        return;
      }


      if (
        state === "closed"
      ) {

        setCallConnectionState(
          "error",
          "Connection closed."
        );
      }
    }
  );
}


/* =========================================================
   CALL RECOVERY
   ========================================================= */

let callRecoveryAttempts = 0;

function attemptCallRecovery(call) {

  if (
    intentionallyClosed ||
    !call
  ) {
    return;
  }


  callRecoveryAttempts++;


  if (
    callRecoveryAttempts > 3
  ) {

    setCallConnectionState(
      "error",
      "Connection could not be recovered."
    );

    return;
  }


  setTimeout(
    function () {

      if (
        intentionallyClosed ||
        currentCall !== call
      ) {
        return;
      }


      const pc =
        call.peerConnection;


      if (!pc) {
        return;
      }


      try {

        if (
          pc.connectionState ===
          "failed" ||
          pc.iceConnectionState ===
          "failed"
        ) {

          pc.restartIce();

        }

      } catch (error) {

        console.warn(
          "Call recovery failed:",
          error
        );
      }

    },
    1500
  );
}


/* =========================================================
   SOUND
   ========================================================= */

async function enableCallSound() {

  const audio =
    document.getElementById(
      "remoteAudio"
    );


  if (!audio) {
    return;
  }


  audio.muted = false;

  audio.volume = 1;


  try {

    await audio.play();


    const button =
      document.getElementById(
        "soundButton"
      );


    if (button) {

      button.textContent =
        "🔊 CALL SOUND ON";

      button.classList.add(
        "hidden"
      );
    }


  } catch (error) {

    console.error(
      "Audio playback failed:",
      error
    );


    alert(
      "Tap the phone's media volume button and try again."
    );
  }
}


/* =========================================================
   MUTE
   ========================================================= */

function toggleMute() {

  if (!localStream) {
    return;
  }


  const tracks =
    localStream.getAudioTracks();


  if (!tracks.length) {
    return;
  }


  isMuted =
    !isMuted;


  tracks.forEach(
    function (track) {

      track.enabled =
        !isMuted;
    }
  );


  /*
    Also disable the raw microphone track.

    This matters when the processed stream is being used.
  */

  if (rawLocalStream) {

    rawLocalStream
      .getAudioTracks()
      .forEach(
        function (track) {

          track.enabled =
            !isMuted;
        }
      );
  }


  const button =
    document.getElementById(
      "muteButton"
    );


  if (button) {

    button.textContent =
      isMuted
        ? "🔇 Unmute"
        : "🎤 Mute";
  }
}


/* =========================================================
   CALL TIMER
   ========================================================= */

function startCallTimer() {

  stopCallTimer();


  callStartTime =
    Date.now();


  timerInterval =
    setInterval(
      function () {

        if (!callStartTime) {
          return;
        }


        const elapsed =
          Math.floor(
            (
              Date.now() -
              callStartTime
            ) / 1000
          );


        const minutes =
          Math.floor(
            elapsed / 60
          )
            .toString()
            .padStart(2, "0");


        const seconds =
          (
            elapsed % 60
          )
            .toString()
            .padStart(2, "0");


        setElementText(
          "callTimer",
          minutes + ":" + seconds
        );

      },
      1000
    );
}


function stopCallTimer() {

  if (timerInterval) {

    clearInterval(
      timerInterval
    );

    timerInterval = null;
  }


  callStartTime = null;


  setElementText(
    "callTimer",
    "00:00"
  );
}


/* =========================================================
   STOP CURRENT CALL
   ========================================================= */

function stopCurrentCall() {

  stopCallTimer();


  if (currentCall) {

    try {
      currentCall.close();
    } catch (error) {}


    currentCall = null;
  }


  const audio =
    document.getElementById(
      "remoteAudio"
    );


  if (audio) {

    audio.pause();

    audio.srcObject = null;
  }
}


/* =========================================================
   END CALL
   ========================================================= */

function endCall() {

  intentionallyClosed = true;


  stopCurrentCall();


  setCallConnectionState(
    "warning",
    "Call ended."
  );


  setElementText(
    "roomStatus",
    "Call ended."
  );


  /*
    Do NOT destroy the room's PeerJS connection
    when ending an individual call.

    This means the host can continue using
    the room instead of rebuilding everything.
  */

  showScreen(
    "adminScreen"
  );


  intentionallyClosed = false;
}


/* =========================================================
   CONSUMER JOIN
   ========================================================= */

function consumerJoinRoom() {

  const input =
    document.getElementById(
      "consumerRoomInput"
    );


  const code =
    input
      ? input.value.trim()
      : "";


  const status =
    document.getElementById(
      "consumerStatus"
    );


  if (!code) {

    if (status) {
      status.textContent =
        "Enter a room code.";
    }

    return;
  }


  if (status) {

    status.textContent =
      "Connecting...";
  }


  const mainInput =
    document.getElementById(
      "roomCodeInput"
    );


  if (mainInput) {
    mainInput.value = code;
  }


  showScreen(
    "landingScreen"
  );


  setTimeout(
    function () {

      joinRoom();

    },
    100
  );
}


/* =========================================================
   VOICE DATABASE
   ========================================================= */

function openVoiceDatabase() {

  return new Promise(
    function (resolve, reject) {

      if (
        !window.indexedDB
      ) {

        resolve(null);

        return;
      }


      const request =
        indexedDB.open(
          "CallAppVoiceDatabase",
          1
        );


      request.onupgradeneeded =
        function (event) {

          const database =
            event.target.result;


          if (
            !database.objectStoreNames.contains(
              "voices"
            )
          ) {

            const store =
              database.createObjectStore(
                "voices",
                {
                  keyPath: "id",
                  autoIncrement: true
                }
              );


            store.createIndex(
              "name",
              "name",
              {
                unique: false
              }
            );
          }
        };


      request.onsuccess =
        function (event) {

          db =
            event.target.result;


          resolve(db);
        };


      request.onerror =
        function () {

          console.error(
            "Voice database error:",
            request.error
          );


          resolve(null);
        };
    }
  );
}


/* =========================================================
   SAVE VOICE SAMPLE
   ========================================================= */

async function saveVoiceSample() {

  const nameInput =
    document.getElementById(
      "voiceNameInput"
    );


  const fileInput =
    document.getElementById(
      "voiceFileInput"
    );


  const name =
    nameInput &&
    nameInput.value.trim()
      ? nameInput.value.trim()
      : "Unnamed Voice";


  const file =
    fileInput &&
    fileInput.files &&
    fileInput.files[0];


  if (!file) {

    setElementText(
      "voiceSaveStatus",
      "Select an audio file first."
    );

    return;
  }


  if (
    !file.type.startsWith("audio/") &&
    !file.type.startsWith("video/")
  ) {

    setElementText(
      "voiceSaveStatus",
      "Please select an audio or video file."
    );

    return;
  }


  setElementText(
    "voiceSaveStatus",
    "Saving voice sample..."
  );


  try {

    const database =
      db ||
      await openVoiceDatabase();


    /*
      IndexedDB is used for voice samples.

      This avoids putting large audio files into
      localStorage.
    */

    if (database) {

      await new Promise(
        function (resolve, reject) {

          const transaction =
            database.transaction(
              "voices",
              "readwrite"
            );


          const store =
            transaction.objectStore(
              "voices"
            );


          store.add({

            name: name,

            file: file,

            type: file.type,

            size: file.size,

            createdAt:
              new Date().toISOString()
          });


          transaction.oncomplete =
            function () {

              resolve();
            };


          transaction.onerror =
            function () {

              reject(
                transaction.error
              );
            };
        }
      );


      setElementText(
        "voiceSaveStatus",
        "Voice sample saved."
      );


      if (nameInput) {
        nameInput.value = "";
      }


      if (fileInput) {
        fileInput.value = "";
      }


      await loadVoiceList();


      return;
    }


    /*
      Fallback:

      If IndexedDB isn't available, we store
      a small DataURL version in localStorage.

      Large files may not fit, so this is only
      a fallback.
    */

    const reader =
      new FileReader();


    reader.onload =
      function (event) {

        const voices =
          JSON.parse(
            localStorage.getItem(
              "callAppVoices"
            ) || "[]"
          );


        voices.push({

          id:
            Date.now(),

          name: name,

          data:
            event.target.result,

          type:
            file.type,

          size:
            file.size,

          createdAt:
            new Date().toISOString()
        });


        try {

          localStorage.setItem(
            "callAppVoices",
            JSON.stringify(
              voices
            )
          );


          setElementText(
            "voiceSaveStatus",
            "Voice sample saved."
          );


          loadVoiceList();

        } catch (error) {

          console.error(
            "Voice localStorage error:",
            error
          );


          setElementText(
            "voiceSaveStatus",
            "File is too large for browser storage. IndexedDB is required."
          );
        }
      };


    reader.onerror =
      function () {

        setElementText(
          "voiceSaveStatus",
          "Could not read voice file."
        );
      };


    reader.readAsDataURL(
      file
    );


  } catch (error) {

    console.error(
      "Save voice error:",
      error
    );


    setElementText(
      "voiceSaveStatus",
      "Could not save voice: " +
      error.message
    );
  }
}


/* =========================================================
   LOAD VOICE LIST
   ========================================================= */

async function loadVoiceList() {

  const container =
    document.getElementById(
      "voiceList"
    );


  if (!container) {
    return;
  }


  container.innerHTML =
    "Loading voices...";


  try {

    const database =
      db ||
      await openVoiceDatabase();


    if (database) {

      const voices =
        await new Promise(
          function (resolve, reject) {

            const transaction =
              database.transaction(
                "voices",
                "readonly"
              );


            const store =
              transaction.objectStore(
                "voices"
              );


            const request =
              store.getAll();


            request.onsuccess =
              function () {

                resolve(
                  request.result || []
                );
              };


            request.onerror =
              function () {

                reject(
                  request.error
                );
              };
          }
        );


      renderVoiceList(
        voices
      );


      return;
    }


    const fallbackVoices =
      JSON.parse(
        localStorage.getItem(
          "callAppVoices"
        ) || "[]"
      );


    renderVoiceList(
      fallbackVoices
    );


  } catch (error) {

    console.error(
      "Load voices error:",
      error
    );


    container.innerHTML =
      "Could not load saved voices.";
  }
}


/* =========================================================
   RENDER VOICES
   ========================================================= */

function renderVoiceList(voices) {

  const container =
    document.getElementById(
      "voiceList"
    );


  if (!container) {
    return;
  }


  if (!voices.length) {

    container.innerHTML =
      `
        <div class="status">
          No saved voices yet.
        </div>
      `;

    return;
  }


  container.innerHTML = "";


  voices.forEach(
    function (voice) {

      const item =
        document.createElement(
          "div"
        );


      item.className =
        "voice-item";


      const name =
        document.createElement(
          "div"
        );


      name.className =
        "voice-name";


      name.textContent =
        voice.name ||
        "Unnamed Voice";


      const info =
        document.createElement(
          "div"
        );


      info.className =
        "voice-info";


      const sizeMB =
        voice.size
          ? (
              voice.size /
              1024 /
              1024
            ).toFixed(2)
          : "unknown";


      info.textContent =
        "Sample • " +
        sizeMB +
        " MB";


      const actions =
        document.createElement(
          "div"
        );


      actions.className =
        "voice-actions";


      const selectButton =
        document.createElement(
          "button"
        );


      selectButton.textContent =
        selectedVoiceId === voice.id
          ? "✓ Selected"
          : "Use Voice";


      if (
        selectedVoiceId === voice.id
      ) {

        selectButton.classList.add(
          "selected"
        );
      }


      selectButton.onclick =
        function () {

          selectVoice(
            voice.id,
            voice.name
          );
        };


      const deleteButton =
        document.createElement(
          "button"
        );


      deleteButton.className =
        "danger";


      deleteButton.textContent =
        "Delete";


      deleteButton.onclick =
        function () {

          deleteVoice(
            voice.id
          );
        };


      actions.appendChild(
        selectButton
      );


      actions.appendChild(
        deleteButton
      );


      item.appendChild(
        name
      );


      item.appendChild(
        info
      );


      item.appendChild(
        actions
      );


      container.appendChild(
        item
      );
    }
  );
}


/* =========================================================
   SELECT VOICE
   ========================================================= */

function selectVoice(id, name) {

  selectedVoiceId =
    id;


  localStorage.setItem(
    "callAppSelectedVoice",
    String(id)
  );


  setElementText(
    "voiceProcessorStatus",
    "Selected voice: " + name
  );


  loadVoiceList();
}


/* =========================================================
   DELETE VOICE
   ========================================================= */

async function deleteVoice(id) {

  if (
    !confirm(
      "Delete this saved voice?"
    )
  ) {
    return;
  }


  try {

    const database =
      db ||
      await openVoiceDatabase();


    if (database) {

      await new Promise(
        function (resolve, reject) {

          const transaction =
            database.transaction(
              "voices",
              "readwrite"
            );


          const store =
            transaction.objectStore(
              "voices"
            );


          store.delete(
            id
          );


          transaction.oncomplete =
            function () {

              resolve();
            };


          transaction.onerror =
            function () {

              reject(
                transaction.error
              );
            };
        }
      );


    } else {

      const voices =
        JSON.parse(
          localStorage.getItem(
            "callAppVoices"
          ) || "[]"
        );


      const filtered =
        voices.filter(
          function (voice) {

            return voice.id !== id;
          }
        );


      localStorage.setItem(
        "callAppVoices",
        JSON.stringify(
          filtered
        )
      );
    }


    if (
      selectedVoiceId === id
    ) {

      selectedVoiceId =
        null;


      localStorage.removeItem(
        "callAppSelectedVoice"
      );
    }


    await loadVoiceList();


  } catch (error) {

    console.error(
      "Delete voice error:",
      error
    );
  }
}


/* =========================================================
   COPY ROOM CODE
   ========================================================= */

async function copyRoomCode() {

  const element =
    document.getElementById(
      "roomCodeDisplay"
    );


  if (!element) {
    return;
  }


  const code =
    element.textContent.trim();


  if (
    !code ||
    code === "------"
  ) {
    return;
  }


  try {

    await navigator.clipboard.writeText(
      code
    );


    setElementText(
      "roomStatus",
      "Room code copied."
    );


  } catch (error) {

    /*
      Fallback for browsers that don't expose
      navigator.clipboard.
    */

    const textarea =
      document.createElement(
        "textarea"
      );


    textarea.value =
      code;


    textarea.style.position =
      "fixed";

    textarea.style.opacity =
      "0";


    document.body.appendChild(
      textarea
    );


    textarea.select();


    try {

      document.execCommand(
        "copy"
      );


      setElementText(
        "roomStatus",
        "Room code copied."
      );

    } catch (copyError) {

      setElementText(
        "roomStatus",
        "Select the room code and copy it manually."
      );
    }


    document.body.removeChild(
      textarea
    );
  }
}


/* =========================================================
   PAGE VISIBILITY
   =========================================================

   Mobile browsers can suspend tabs.

   We don't destroy the call when the page becomes
   hidden. When it becomes visible again, we check
   the connection and try recovery if necessary.
   ========================================================= */

document.addEventListener(
  "visibilitychange",
  function () {

    if (
      document.visibilityState ===
      "visible"
    ) {

      console.log(
        "Page visible again."
      );


      if (
        peer &&
        peer.disconnected &&
        !intentionallyClosed
      ) {

        schedulePeerReconnect();
      }


      const audio =
        document.getElementById(
          "remoteAudio"
        );


      if (
        audio &&
        audio.srcObject &&
        audio.paused
      ) {

        audio
          .play()
          .catch(
            function () {}
          );
      }
    }
  }
);


/* =========================================================
   NETWORK CHANGE MONITORING
   ========================================================= */

window.addEventListener(
  "online",
  function () {

    console.log(
      "Internet connection restored."
    );


    if (
      peer &&
      peer.disconnected &&
      !intentionallyClosed
    ) {

      schedulePeerReconnect();
    }


    setCallConnectionState(
      "warning",
      "Internet restored. Checking connection..."
    );
  }
);


window.addEventListener(
  "offline",
  function () {

    console.warn(
      "Internet connection lost."
    );


    setCallConnectionState(
      "warning",
      "Internet connection lost."
    );
  }
);


/* =========================================================
   CLEANUP
   ========================================================= */

window.addEventListener(
  "beforeunload",
  function () {

    intentionallyClosed = true;


    stopCurrentCall();


    cleanupAudioNodes();


    stopVoiceMeter();


    if (rawLocalStream) {

      rawLocalStream
        .getTracks()
        .forEach(
          function (track) {

            track.stop();
          }
        );
    }


    destroyPeer();
  }
);


/* =========================================================
   INITIALIZATION
   ========================================================= */

async function initializeApp() {

  console.log(
    "Call App initializing..."
  );


  loadProfile();


  setupAvatarInput();


  /*
    Restore selected voice.
  */

  const savedVoice =
    localStorage.getItem(
      "callAppSelectedVoice"
    );


  if (savedVoice) {

    selectedVoiceId =
      isNaN(Number(savedVoice))
        ? savedVoice
        : Number(savedVoice);
  }


  /*
    Open voice database.
  */

  try {

    await openVoiceDatabase();

  } catch (error) {

    console.warn(
      "Voice database unavailable:",
      error
    );
  }


  await loadVoiceList();


  setVoiceMode(
    "normal"
  );


  /*
    Enter key support for room code.
  */

  const roomInput =
    document.getElementById(
      "roomCodeInput"
    );


  if (roomInput) {

    roomInput.addEventListener(
      "keydown",
      function (event) {

        if (
          event.key ===
          "Enter"
        ) {

          event.preventDefault();

          joinRoom();
        }
      }
    );
  }


  const adminPassword =
    document.getElementById(
      "adminPasswordInput"
    );


  if (adminPassword) {

    adminPassword.addEventListener(
      "keydown",
      function (event) {

        if (
          event.key ===
          "Enter"
        ) {

          event.preventDefault();

          adminLogin();
        }
      }
    );
  }


  console.log(
    "Call App ready."
  );
}


/* =========================================================
   START
   ========================================================= */

if (
  document.readyState ===
  "loading"
) {

  document.addEventListener(
    "DOMContentLoaded",
    initializeApp
  );

} else {

  initializeApp();
}
