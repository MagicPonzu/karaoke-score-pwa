import { today } from "./domain.js";

export function captureRectangle(
  videoWidth,
  videoHeight,
  displayWidth,
  displayHeight,
) {
  if (
    [videoWidth, videoHeight, displayWidth, displayHeight].some(
      (v) => !Number.isFinite(v) || v <= 0,
    )
  )
    throw Error("カメラの映像が準備できていません。");
  const scale = Math.max(
      displayWidth / videoWidth,
      displayHeight / videoHeight,
    ),
    offsetX = (displayWidth - videoWidth * scale) / 2,
    offsetY = (displayHeight - videoHeight * scale) / 2;
  const frameWidth = Math.min(
      displayWidth * 0.9,
      (displayHeight * 0.9 * 16) / 9,
    ),
    frameHeight = (frameWidth * 9) / 16;
  return {
    left: ((displayWidth - frameWidth) / 2 - offsetX) / scale,
    top: ((displayHeight - frameHeight) / 2 - offsetY) / scale,
    width: frameWidth / scale,
    height: frameHeight / scale,
  };
}
export function mountCameraGuide(root, { signal, onCapture, onCancel }) {
  const make = (tag, text, properties = {}) => {
    const n = document.createElement(tag);
    if (text) n.textContent = text;
    Object.assign(n, properties);
    return n;
  };
  const box = make("div", null, { className: "camera-box" }),
    video = make("video", null, {
      autoplay: true,
      muted: true,
      playsInline: true,
      ariaLabel: "端末内のカメラ映像",
    }),
    frame = make("div", null, { className: "camera-frame" });
  frame.setAttribute("aria-hidden", "true");
  frame.append(make("span", "画面全体を枠の内側に入れる"));
  box.append(video, frame);
  const status = make(
    "p",
    "iPhoneを横向きにすると合わせやすくなります。画面全体を入れ、反射を避けてください。",
    { role: "status" },
  );
  const start = make("button", "カメラを起動", {
      type: "button",
      className: "primary",
    }),
    capture = make("button", "この枠で撮影", {
      type: "button",
      className: "primary",
      hidden: true,
    }),
    cancel = make("button", "取り込みへ戻る", { type: "button" }),
    actions = make("div", null, { className: "actions" });
  actions.append(start, capture, cancel);
  root.append(box, status, actions);
  let stream = null,
    closed = false,
    starting = false;
  function stop() {
    if (closed) return;
    closed = true;
    stream?.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
    signal.removeEventListener("abort", stop);
    document.removeEventListener("visibilitychange", hidden);
  }
  function hidden() {
    if (document.hidden) {
      stop();
      onCancel("カメラを閉じました。");
    }
  }
  signal.addEventListener("abort", stop, { once: true });
  document.addEventListener("visibilitychange", hidden);
  cancel.onclick = () => {
    stop();
    onCancel("");
  };
  start.onclick = async () => {
    if (starting || closed) return;
    starting = true;
    start.disabled = true;
    status.textContent = "カメラを準備しています。";
    try {
      if (!navigator.mediaDevices?.getUserMedia)
        throw Error(
          "この環境ではガイド撮影を利用できません。戻って「標準カメラで撮影」か保存済み写真を使ってください。",
        );
      const media = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 2560 },
          height: { ideal: 1440 },
        },
      });
      if (closed || signal.aborted) {
        media.getTracks().forEach((t) => t.stop());
        return;
      }
      stream = media;
      video.srcObject = stream;
      await video.play();
      if (closed) return;
      start.hidden = true;
      capture.hidden = false;
      status.textContent =
        "画面の四隅と文字が枠内にはっきり写るようにしてください。少し斜めでも読み取りを補正します。枠内だけを読み取ります。";
    } catch (e) {
      if (closed) return;
      stream?.getTracks().forEach((t) => t.stop());
      stream = null;
      video.srcObject = null;
      status.textContent =
        e.name === "NotAllowedError"
          ? "カメラを利用できません。Safariの許可を確認するか、戻って標準カメラ・保存済み写真を使ってください。"
          : e.message;
      start.disabled = false;
    } finally {
      starting = false;
    }
  };
  capture.onclick = async () => {
    if (closed) return;
    capture.disabled = true;
    const captureDate = today();
    try {
      const r = captureRectangle(
          video.videoWidth,
          video.videoHeight,
          box.clientWidth,
          box.clientHeight,
        ),
        canvas = document.createElement("canvas"),
        scale = Math.min(1, 2560 / r.width);
      canvas.width = Math.round(r.width * scale);
      canvas.height = Math.round(r.height * scale);
      canvas
        .getContext("2d")
        .drawImage(
          video,
          r.left,
          r.top,
          r.width,
          r.height,
          0,
          0,
          canvas.width,
          canvas.height,
        );
      const blob = await new Promise((resolve, reject) =>
        canvas.toBlob(
          (b) =>
            b
              ? resolve(b)
              : reject(Error("撮影できませんでした。もう一度お試しください。")),
          "image/jpeg",
          0.95,
        ),
      );
      if (closed) return;
      stop();
      await onCapture(
        new File([blob], "camera.jpg", { type: "image/jpeg" }),
        captureDate,
      );
    } catch (e) {
      if (!closed) {
        status.textContent = e.message;
        capture.disabled = false;
      }
    }
  };
  return stop;
}
