import { useState, useRef, useCallback, useEffect } from "react";

// ─── Constants ───
const GRAVITY = 9.81;

const BODY_SEGMENT_RATIOS = {
  head: { mass: 0.081, comFromProximal: 0.5 },
  trunk: { mass: 0.497, comFromProximal: 0.5 },
  upperArm: { mass: 0.028, comFromProximal: 0.436 },
  forearm: { mass: 0.016, comFromProximal: 0.430 },
  hand: { mass: 0.006, comFromProximal: 0.506 },
  thigh: { mass: 0.100, comFromProximal: 0.433 },
  shank: { mass: 0.047, comFromProximal: 0.433 },
};

const DEFAULT_BODY_WEIGHT = 70;

const RISK_COLORS = {
  safe: { bg: "#0EA5E9", text: "#fff", label: "安全", gradient: "linear-gradient(135deg, #0EA5E9, #38BDF8)" },
  caution: { bg: "#F59E0B", text: "#fff", label: "注意", gradient: "linear-gradient(135deg, #F59E0B, #FBBF24)" },
  danger: { bg: "#EF4444", text: "#fff", label: "危険", gradient: "linear-gradient(135deg, #EF4444, #F87171)" },
};

const POSE_CONNECTIONS = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24], [23, 25], [24, 26],
  [25, 27], [26, 28], [0, 11], [0, 12],
];

const PHOTO_GUIDES = [
  { label: "立ち作業", icon: "🧍", desc: "直立姿勢での作業" },
  { label: "持ち上げ", icon: "🏋️", desc: "物を持ち上げる動作" },
  { label: "しゃがみ", icon: "🧎", desc: "しゃがみ姿勢の作業" },
  { label: "デスクワーク", icon: "🪑", desc: "座位での作業" },
];

// ─── Utility Functions ───
function calcAngle(a, b, c) {
  const ab = { x: a.x - b.x, y: a.y - b.y };
  const cb = { x: c.x - b.x, y: c.y - b.y };
  const dot = ab.x * cb.x + ab.y * cb.y;
  const magAB = Math.sqrt(ab.x ** 2 + ab.y ** 2);
  const magCB = Math.sqrt(cb.x ** 2 + cb.y ** 2);
  if (magAB === 0 || magCB === 0) return 0;
  const cosA = Math.max(-1, Math.min(1, dot / (magAB * magCB)));
  return (Math.acos(cosA) * 180) / Math.PI;
}

function dist(a, b) {
  return Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2);
}

function midpoint(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function classifyOWAS(angles) {
  let backCode = 1, armCode = 1, legCode = 1;
  const trunkAngle = angles.trunk || 0;
  if (trunkAngle < 20) backCode = 1;
  else if (trunkAngle < 45) backCode = 2;
  else if (trunkAngle < 90) backCode = 3;
  else backCode = 4;

  const shoulderAngle = Math.max(angles.leftShoulder || 0, angles.rightShoulder || 0);
  if (shoulderAngle < 45) armCode = 1;
  else if (shoulderAngle < 90) armCode = 2;
  else armCode = 3;

  const kneeAngle = Math.min(angles.leftKnee || 180, angles.rightKnee || 180);
  if (kneeAngle > 150) legCode = 1;
  else if (kneeAngle > 110) legCode = 2;
  else if (kneeAngle > 70) legCode = 3;
  else legCode = 4;

  return { backCode, armCode, legCode };
}

function getActionCategory(codes, loadKg) {
  const { backCode, armCode, legCode } = codes;
  let loadCode = 1;
  if (loadKg > 20) loadCode = 3;
  else if (loadKg > 10) loadCode = 2;

  const score = backCode + armCode + legCode + loadCode;
  if (score <= 5) return 1;
  if (score <= 8) return 2;
  if (score <= 11) return 3;
  return 4;
}

function getRiskLevel(ac) {
  if (ac <= 1) return "safe";
  if (ac <= 2) return "caution";
  return "danger";
}

function getJointRisk(angle, thresholds) {
  if (angle < thresholds[0]) return "safe";
  if (angle < thresholds[1]) return "caution";
  return "danger";
}

function calcMoment(segMassRatio, bodyWeight, leverArm, externalLoad = 0, extLeverArm = 0) {
  const segForce = segMassRatio * bodyWeight * GRAVITY;
  return segForce * leverArm + externalLoad * GRAVITY * extLeverArm;
}

function generateAdvice(jointAnalysis, ac, loadKg) {
  const advice = [];
  if (ac >= 3) {
    advice.push("⚠️ この姿勢は身体への負荷が高く、早急な改善が必要です。");
  }
  const trunk = jointAnalysis.find(j => j.name === "体幹");
  if (trunk && trunk.angle > 30) {
    advice.push(`💡 体幹の前傾角度が${Math.round(trunk.angle)}°です。対象物を作業台に載せるなどして、前傾を30°以下に抑えてください。`);
  }
  const shoulders = jointAnalysis.filter(j => j.name.includes("肩"));
  shoulders.forEach(s => {
    if (s.angle > 60) {
      advice.push(`💡 ${s.name}の挙上角度が${Math.round(s.angle)}°です。対象物をあと10〜15cm体に近づけると肩への負荷を軽減できます。`);
    }
  });
  const knees = jointAnalysis.filter(j => j.name.includes("膝"));
  knees.forEach(k => {
    if (k.angle < 110) {
      advice.push(`💡 ${k.name}の屈曲が深い状態です。しゃがみ作業を減らし、適切な高さの作業台や踏み台を使用してください。`);
    }
  });
  if (loadKg > 15) {
    advice.push(`💡 取り扱い重量が${loadKg}kgです。可能であれば台車やリフト等の補助器具を使用し、人力での持ち上げ重量を軽減してください。`);
  }
  if (advice.length === 0) {
    advice.push("✅ 現在の姿勢は比較的安全です。引き続き正しい姿勢を維持してください。");
  }
  return advice;
}

// ─── Styles ───
const font = "'Noto Sans JP', 'Helvetica Neue', sans-serif";
const titleFont = "'M PLUS Rounded 1c', 'Noto Sans JP', sans-serif";

const styles = {
  app: {
    fontFamily: font,
    minHeight: "100vh",
    background: "#F0F4F8",
    color: "#1E293B",
  },
  header: {
    background: "linear-gradient(135deg, #0F172A 0%, #1E3A5F 50%, #0F172A 100%)",
    color: "#fff",
    padding: "20px 24px",
    textAlign: "center",
    position: "relative",
    overflow: "hidden",
  },
  headerTitle: {
    fontFamily: titleFont,
    fontSize: "22px",
    fontWeight: 800,
    margin: 0,
    letterSpacing: "1px",
    position: "relative",
    zIndex: 1,
  },
  headerSub: {
    fontSize: "12px",
    opacity: 0.7,
    marginTop: 4,
    fontWeight: 400,
    position: "relative",
    zIndex: 1,
  },
  nav: {
    display: "flex",
    gap: 0,
    background: "#fff",
    borderBottom: "1px solid #E2E8F0",
    position: "sticky",
    top: 0,
    zIndex: 100,
    boxShadow: "0 2px 8px rgba(0,0,0,0.04)",
  },
  navBtn: (active) => ({
    flex: 1,
    padding: "14px 8px",
    border: "none",
    background: active ? "#0F172A" : "transparent",
    color: active ? "#fff" : "#64748B",
    fontFamily: font,
    fontSize: "13px",
    fontWeight: active ? 700 : 500,
    cursor: "pointer",
    transition: "all 0.2s",
    borderBottom: active ? "3px solid #38BDF8" : "3px solid transparent",
  }),
  container: {
    maxWidth: 640,
    margin: "0 auto",
    padding: "16px",
  },
  card: {
    background: "#fff",
    borderRadius: 16,
    padding: "24px",
    marginBottom: 16,
    boxShadow: "0 1px 4px rgba(0,0,0,0.06), 0 4px 16px rgba(0,0,0,0.04)",
    border: "1px solid #E2E8F0",
  },
  sectionTitle: {
    fontFamily: titleFont,
    fontSize: "16px",
    fontWeight: 700,
    color: "#0F172A",
    marginBottom: 16,
    display: "flex",
    alignItems: "center",
    gap: 8,
  },
  uploadZone: {
    border: "2px dashed #CBD5E1",
    borderRadius: 12,
    padding: "40px 20px",
    textAlign: "center",
    cursor: "pointer",
    transition: "all 0.2s",
    background: "#F8FAFC",
  },
  uploadIcon: {
    fontSize: 48,
    marginBottom: 12,
  },
  guideRow: {
    display: "grid",
    gridTemplateColumns: "repeat(4, 1fr)",
    gap: 8,
    marginTop: 16,
  },
  guideItem: {
    textAlign: "center",
    padding: "12px 4px",
    background: "#F1F5F9",
    borderRadius: 10,
    fontSize: "11px",
    color: "#475569",
  },
  guideIcon: {
    fontSize: 28,
    display: "block",
    marginBottom: 4,
  },
  inputGroup: {
    marginTop: 16,
  },
  label: {
    display: "block",
    fontSize: "13px",
    fontWeight: 600,
    color: "#334155",
    marginBottom: 6,
  },
  input: {
    width: "100%",
    padding: "14px 16px",
    border: "2px solid #E2E8F0",
    borderRadius: 10,
    fontSize: "18px",
    fontWeight: 700,
    fontFamily: font,
    boxSizing: "border-box",
    outline: "none",
    transition: "border-color 0.2s",
    textAlign: "center",
    letterSpacing: 2,
  },
  primaryBtn: {
    width: "100%",
    padding: "16px",
    background: "linear-gradient(135deg, #0F172A, #1E3A5F)",
    color: "#fff",
    border: "none",
    borderRadius: 12,
    fontSize: "16px",
    fontWeight: 700,
    fontFamily: font,
    cursor: "pointer",
    marginTop: 20,
    transition: "opacity 0.2s",
    letterSpacing: 1,
  },
  disabledBtn: {
    opacity: 0.5,
    cursor: "not-allowed",
  },
  previewImg: {
    width: "100%",
    borderRadius: 12,
    maxHeight: 400,
    objectFit: "contain",
    background: "#000",
  },
  riskBadge: (level) => ({
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    padding: "8px 18px",
    borderRadius: 30,
    background: RISK_COLORS[level].gradient,
    color: RISK_COLORS[level].text,
    fontWeight: 800,
    fontSize: "14px",
    letterSpacing: 1,
  }),
  riskCircle: (level) => ({
    width: 12,
    height: 12,
    borderRadius: "50%",
    background: "#fff",
    opacity: 0.6,
  }),
  jointRow: {
    display: "flex",
    alignItems: "center",
    padding: "12px 0",
    borderBottom: "1px solid #F1F5F9",
    gap: 12,
  },
  jointDot: (level) => ({
    width: 14,
    height: 14,
    borderRadius: "50%",
    background: RISK_COLORS[level].bg,
    flexShrink: 0,
    boxShadow: `0 0 6px ${RISK_COLORS[level].bg}44`,
  }),
  jointName: {
    flex: 1,
    fontSize: "14px",
    fontWeight: 600,
    color: "#334155",
  },
  jointVal: {
    fontSize: "13px",
    color: "#64748B",
    fontWeight: 500,
    textAlign: "right",
    minWidth: 80,
  },
  adviceBox: {
    background: "#FFFBEB",
    border: "1px solid #FDE68A",
    borderRadius: 12,
    padding: "16px",
    marginTop: 12,
    fontSize: "13px",
    lineHeight: 1.8,
    color: "#92400E",
  },
  canvasContainer: {
    position: "relative",
    width: "100%",
    borderRadius: 12,
    overflow: "hidden",
    background: "#0F172A",
  },
  overlayCanvas: {
    position: "absolute",
    top: 0,
    left: 0,
    width: "100%",
    height: "100%",
  },
  ctaCard: {
    background: "linear-gradient(135deg, #0F172A 0%, #1E3A5F 100%)",
    borderRadius: 16,
    padding: "28px 24px",
    color: "#fff",
    textAlign: "center",
    marginTop: 16,
  },
  ctaTitle: {
    fontFamily: titleFont,
    fontSize: "18px",
    fontWeight: 800,
    marginBottom: 8,
  },
  ctaText: {
    fontSize: "13px",
    opacity: 0.8,
    lineHeight: 1.6,
    marginBottom: 20,
  },
  ctaBtn: {
    display: "inline-block",
    padding: "14px 32px",
    background: "#38BDF8",
    color: "#0F172A",
    borderRadius: 30,
    fontWeight: 800,
    fontSize: "14px",
    border: "none",
    cursor: "pointer",
    fontFamily: font,
    letterSpacing: 1,
  },
  acDisplay: {
    textAlign: "center",
    padding: "24px",
  },
  acNumber: (level) => ({
    fontSize: 64,
    fontWeight: 900,
    fontFamily: titleFont,
    color: RISK_COLORS[level].bg,
    lineHeight: 1,
  }),
  acLabel: {
    fontSize: "13px",
    color: "#64748B",
    marginTop: 4,
  },
  detailTable: {
    width: "100%",
    fontSize: "12px",
    borderCollapse: "collapse",
    marginTop: 12,
  },
  th: {
    textAlign: "left",
    padding: "8px 10px",
    background: "#F1F5F9",
    fontWeight: 700,
    color: "#334155",
    borderBottom: "2px solid #E2E8F0",
    fontSize: "11px",
  },
  td: {
    padding: "8px 10px",
    borderBottom: "1px solid #F1F5F9",
    color: "#475569",
  },
  progressBar: {
    height: 4,
    background: "#E2E8F0",
    borderRadius: 2,
    overflow: "hidden",
    marginTop: 16,
  },
  progressFill: (pct) => ({
    height: "100%",
    width: `${pct}%`,
    background: "linear-gradient(90deg, #38BDF8, #0EA5E9)",
    borderRadius: 2,
    transition: "width 0.8s ease",
  }),
  historyItem: {
    display: "flex",
    alignItems: "center",
    padding: "14px 16px",
    background: "#fff",
    borderRadius: 12,
    marginBottom: 8,
    gap: 12,
    border: "1px solid #E2E8F0",
    cursor: "pointer",
    transition: "all 0.2s",
  },
  emptyState: {
    textAlign: "center",
    padding: "60px 20px",
    color: "#94A3B8",
  },
  compareGrid: {
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    gap: 12,
    marginTop: 12,
  },
  modalOverlay: {
    position: "fixed",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    background: "rgba(0,0,0,0.6)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 1000,
    padding: 16,
  },
  modal: {
    background: "#fff",
    borderRadius: 20,
    padding: "28px",
    maxWidth: 400,
    width: "100%",
    maxHeight: "80vh",
    overflow: "auto",
  },
};

// ─── Main App Component ───
export default function App() {
  const [page, setPage] = useState("assess");
  const [image, setImage] = useState(null);
  const [imageFile, setImageFile] = useState(null);
  const [loadKg, setLoadKg] = useState("");
  const [taskName, setTaskName] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState(null);
  const [history, setHistory] = useState([]);
  const [compareItems, setCompareItems] = useState([]);
  const [showDetail, setShowDetail] = useState(false);
  const [mediapipeLoaded, setMediapipeLoaded] = useState(false);
  const [mpError, setMpError] = useState(null);

  const fileInputRef = useRef(null);
  const canvasRef = useRef(null);
  const imgRef = useRef(null);
  const poseRef = useRef(null);

  // Load MediaPipe
  useEffect(() => {
    const loadMP = async () => {
      try {
        if (window.Pose) {
          setMediapipeLoaded(true);
          return;
        }
        const scripts = [
          "https://cdn.jsdelivr.net/npm/@mediapipe/camera_utils/camera_utils.js",
          "https://cdn.jsdelivr.net/npm/@mediapipe/drawing_utils/drawing_utils.js",
          "https://cdn.jsdelivr.net/npm/@mediapipe/pose/pose.js",
        ];
        for (const src of scripts) {
          await new Promise((resolve, reject) => {
            if (document.querySelector(`script[src="${src}"]`)) { resolve(); return; }
            const s = document.createElement("script");
            s.src = src;
            s.onload = resolve;
            s.onerror = reject;
            document.head.appendChild(s);
          });
        }
        // Wait for Pose to become available
        let attempts = 0;
        const waitForPose = () => {
          if (window.Pose) {
            setMediapipeLoaded(true);
          } else if (attempts < 50) {
            attempts++;
            setTimeout(waitForPose, 100);
          } else {
            setMpError("MediaPipeの読み込みがタイムアウトしました");
          }
        };
        waitForPose();
      } catch (e) {
        setMpError("MediaPipeの読み込みに失敗しました。ネットワーク接続を確認してください。");
      }
    };
    loadMP();
  }, []);

  const handleFileSelect = useCallback((e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImageFile(file);
    const reader = new FileReader();
    reader.onload = (ev) => setImage(ev.target.result);
    reader.readAsDataURL(file);
    setResult(null);
  }, []);

  const runAnalysis = useCallback(async () => {
    if (!image || !mediapipeLoaded) return;
    setAnalyzing(true);
    setProgress(10);

    try {
      const pose = new window.Pose({
        locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/pose/${file}`,
      });
      pose.setOptions({
        modelComplexity: 2,
        smoothLandmarks: true,
        minDetectionConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });

      poseRef.current = pose;
      setProgress(30);

      const landmarks = await new Promise((resolve, reject) => {
        pose.onResults((results) => {
          if (results.poseLandmarks && results.poseLandmarks.length > 0) {
            resolve(results.poseLandmarks);
          } else {
            reject(new Error("姿勢を検出できませんでした。全身が写った画像をお使いください。"));
          }
        });

        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = async () => {
          const tempCanvas = document.createElement("canvas");
          tempCanvas.width = img.naturalWidth;
          tempCanvas.height = img.naturalHeight;
          const ctx = tempCanvas.getContext("2d");
          ctx.drawImage(img, 0, 0);
          imgRef.current = img;
          setProgress(50);
          await pose.send({ image: tempCanvas });
        };
        img.onerror = () => reject(new Error("画像の読み込みに失敗しました"));
        img.src = image;
      });

      setProgress(70);

      // Calculate angles
      const lm = landmarks;
      const nose = lm[0];
      const lShoulder = lm[11], rShoulder = lm[12];
      const lElbow = lm[13], rElbow = lm[14];
      const lWrist = lm[15], rWrist = lm[16];
      const lHip = lm[23], rHip = lm[24];
      const lKnee = lm[25], rKnee = lm[26];
      const lAnkle = lm[27], rAnkle = lm[28];

      const shoulderMid = midpoint(lShoulder, rShoulder);
      const hipMid = midpoint(lHip, rHip);
      const vertical = { x: hipMid.x, y: hipMid.y - 0.3 };

      const trunkAngle = calcAngle(vertical, hipMid, shoulderMid);
      const leftShoulderAngle = calcAngle(lHip, lShoulder, lElbow);
      const rightShoulderAngle = calcAngle(rHip, rShoulder, rElbow);
      const leftElbowAngle = calcAngle(lShoulder, lElbow, lWrist);
      const rightElbowAngle = calcAngle(rShoulder, rElbow, rWrist);
      const leftKneeAngle = calcAngle(lHip, lKnee, lAnkle);
      const rightKneeAngle = calcAngle(rHip, rKnee, rAnkle);

      const neckAngle = calcAngle(nose, shoulderMid, hipMid);

      const angles = {
        trunk: trunkAngle,
        leftShoulder: 180 - leftShoulderAngle,
        rightShoulder: 180 - rightShoulderAngle,
        leftElbow: leftElbowAngle,
        rightElbow: rightElbowAngle,
        leftKnee: leftKneeAngle,
        rightKnee: rightKneeAngle,
        neck: neckAngle > 90 ? 180 - neckAngle : neckAngle,
      };

      setProgress(80);

      // OWAS
      const owasCodes = classifyOWAS(angles);
      const kg = parseFloat(loadKg) || 0;
      const ac = getActionCategory(owasCodes, kg);
      const overallRisk = getRiskLevel(ac);

      // Joint analysis
      const trunkLever = dist(hipMid, shoulderMid) * Math.sin((trunkAngle * Math.PI) / 180) * 1.0;
      const shoulderLeverL = dist(lShoulder, lElbow) * Math.sin(((180 - leftShoulderAngle) * Math.PI) / 180) * 0.8;
      const shoulderLeverR = dist(rShoulder, rElbow) * Math.sin(((180 - rightShoulderAngle) * Math.PI) / 180) * 0.8;

      const bw = DEFAULT_BODY_WEIGHT;
      const trunkMoment = calcMoment(BODY_SEGMENT_RATIOS.trunk.mass, bw, trunkLever * 0.5, kg, trunkLever * 0.3);
      const lShoulderMoment = calcMoment(BODY_SEGMENT_RATIOS.upperArm.mass, bw, shoulderLeverL * 0.3, kg * 0.5, shoulderLeverL * 0.2);
      const rShoulderMoment = calcMoment(BODY_SEGMENT_RATIOS.upperArm.mass, bw, shoulderLeverR * 0.3, kg * 0.5, shoulderLeverR * 0.2);

      const jointAnalysis = [
        { name: "体幹", angle: trunkAngle, moment: trunkMoment * 120, risk: getJointRisk(trunkAngle, [20, 45]) },
        { name: "首", angle: angles.neck, moment: calcMoment(BODY_SEGMENT_RATIOS.head.mass, bw, 0.1, 0, 0) * 40, risk: getJointRisk(angles.neck, [15, 30]) },
        { name: "左肩", angle: 180 - leftShoulderAngle, moment: lShoulderMoment * 80, risk: getJointRisk(180 - leftShoulderAngle, [45, 90]) },
        { name: "右肩", angle: 180 - rightShoulderAngle, moment: rShoulderMoment * 80, risk: getJointRisk(180 - rightShoulderAngle, [45, 90]) },
        { name: "左肘", angle: leftElbowAngle, moment: calcMoment(BODY_SEGMENT_RATIOS.forearm.mass, bw, 0.15, kg * 0.5, 0.1) * 30, risk: getJointRisk(180 - leftElbowAngle, [45, 90]) },
        { name: "右肘", angle: rightElbowAngle, moment: calcMoment(BODY_SEGMENT_RATIOS.forearm.mass, bw, 0.15, kg * 0.5, 0.1) * 30, risk: getJointRisk(180 - rightElbowAngle, [45, 90]) },
        { name: "左膝", angle: leftKneeAngle, moment: calcMoment(BODY_SEGMENT_RATIOS.thigh.mass, bw, 0.2, 0, 0) * 60, risk: getJointRisk(180 - leftKneeAngle, [30, 70]) },
        { name: "右膝", angle: rightKneeAngle, moment: calcMoment(BODY_SEGMENT_RATIOS.thigh.mass, bw, 0.2, 0, 0) * 60, risk: getJointRisk(180 - rightKneeAngle, [30, 70]) },
      ];

      const advice = generateAdvice(jointAnalysis, ac, kg);

      setProgress(100);

      const analysisResult = {
        id: Date.now(),
        timestamp: new Date().toLocaleString("ja-JP"),
        taskName: taskName || "無題の作業",
        loadKg: kg,
        image,
        landmarks: lm,
        angles,
        owasCodes,
        ac,
        overallRisk,
        jointAnalysis,
        advice,
      };

      // Draw skeleton overlay
      setTimeout(() => {
        drawSkeleton(analysisResult);
      }, 200);

      setResult(analysisResult);
      setHistory((prev) => [analysisResult, ...prev].slice(0, 20));
      setPage("result");
    } catch (err) {
      alert(err.message || "解析中にエラーが発生しました");
    } finally {
      setAnalyzing(false);
      setProgress(0);
      if (poseRef.current) {
        poseRef.current.close();
        poseRef.current = null;
      }
    }
  }, [image, loadKg, taskName, mediapipeLoaded]);

  const drawSkeleton = useCallback((res) => {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img) return;
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, w, h);

    const lm = res.landmarks;
    // Draw connections
    POSE_CONNECTIONS.forEach(([a, b]) => {
      const pa = lm[a], pb = lm[b];
      if (!pa || !pb) return;
      ctx.beginPath();
      ctx.moveTo(pa.x * w, pa.y * h);
      ctx.lineTo(pb.x * w, pb.y * h);
      ctx.strokeStyle = "#38BDF8";
      ctx.lineWidth = Math.max(3, w * 0.005);
      ctx.lineCap = "round";
      ctx.stroke();
    });

    // Draw joint dots with risk color
    const jointMap = {
      11: "左肩", 12: "右肩", 13: "左肘", 14: "右肘",
      23: "左膝", 24: "右膝", 25: "左膝", 26: "右膝",
    };
    const riskMap = {};
    res.jointAnalysis.forEach(j => { riskMap[j.name] = j.risk; });

    [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28].forEach((i) => {
      const p = lm[i];
      if (!p) return;
      const name = jointMap[i];
      const risk = name ? (riskMap[name] || "safe") : "safe";
      const r = Math.max(6, w * 0.01);
      ctx.beginPath();
      ctx.arc(p.x * w, p.y * h, r, 0, Math.PI * 2);
      ctx.fillStyle = RISK_COLORS[risk].bg;
      ctx.fill();
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 2;
      ctx.stroke();
    });
  }, []);

  // ─── Pages ───
  const renderAssessPage = () => (
    <div style={styles.container}>
      {/* Shooting Guide */}
      <div style={styles.card}>
        <div style={styles.sectionTitle}>📸 撮影ガイド</div>
        <div style={{ fontSize: 13, color: "#64748B", lineHeight: 1.6, marginBottom: 12 }}>
          頭から足先まで<strong>全身</strong>が収まるように撮影してください。横向きの撮影がより正確な結果を得られます。
        </div>
        <div style={styles.guideRow}>
          {PHOTO_GUIDES.map((g) => (
            <div key={g.label} style={styles.guideItem}>
              <span style={styles.guideIcon}>{g.icon}</span>
              <strong>{g.label}</strong>
              <div style={{ fontSize: 10, color: "#94A3B8", marginTop: 2 }}>{g.desc}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Upload */}
      <div style={styles.card}>
        <div style={styles.sectionTitle}>📤 画像アップロード</div>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={handleFileSelect}
          style={{ display: "none" }}
        />
        {!image ? (
          <div
            style={styles.uploadZone}
            onClick={() => fileInputRef.current?.click()}
          >
            <div style={styles.uploadIcon}>📷</div>
            <div style={{ fontSize: 15, fontWeight: 700, color: "#334155" }}>
              タップして写真を選択
            </div>
            <div style={{ fontSize: 12, color: "#94A3B8", marginTop: 8 }}>
              カメラで撮影、またはギャラリーから選択
            </div>
          </div>
        ) : (
          <div>
            <img src={image} alt="preview" style={styles.previewImg} />
            <button
              onClick={() => { setImage(null); setImageFile(null); setResult(null); }}
              style={{
                marginTop: 10, background: "none", border: "1px solid #CBD5E1",
                borderRadius: 8, padding: "8px 16px", fontSize: 13, color: "#64748B",
                cursor: "pointer", fontFamily: font,
              }}
            >
              🔄 画像を変更
            </button>
          </div>
        )}
      </div>

      {/* Input */}
      {image && (
        <div style={styles.card}>
          <div style={styles.sectionTitle}>⚙️ 作業情報</div>
          <div style={styles.inputGroup}>
            <label style={styles.label}>作業名（任意）</label>
            <input
              type="text"
              placeholder="例：パレット積み替え作業"
              value={taskName}
              onChange={(e) => setTaskName(e.target.value)}
              style={{ ...styles.input, fontSize: 14, textAlign: "left", letterSpacing: 0 }}
            />
          </div>
          <div style={{ ...styles.inputGroup, marginTop: 14 }}>
            <label style={styles.label}>
              対象物の重量（kg）<span style={{ color: "#EF4444" }}>*必須</span>
            </label>
            <input
              type="number"
              inputMode="decimal"
              placeholder="0"
              value={loadKg}
              onChange={(e) => setLoadKg(e.target.value)}
              style={styles.input}
              min="0"
              step="0.1"
            />
            <div style={{ fontSize: 11, color: "#94A3B8", marginTop: 6 }}>
              ※ 自重のみの作業は「0」と入力してください
            </div>
          </div>

          {mpError && (
            <div style={{ ...styles.adviceBox, background: "#FEE2E2", borderColor: "#FECACA", color: "#991B1B", marginTop: 12 }}>
              {mpError}
            </div>
          )}

          <button
            onClick={runAnalysis}
            disabled={analyzing || loadKg === "" || !mediapipeLoaded}
            style={{
              ...styles.primaryBtn,
              ...(analyzing || loadKg === "" || !mediapipeLoaded ? styles.disabledBtn : {}),
            }}
          >
            {!mediapipeLoaded
              ? "⏳ AIモデル読み込み中..."
              : analyzing
              ? "🔍 AI解析中..."
              : "🚀 AI姿勢解析を開始"}
          </button>

          {analyzing && (
            <div style={styles.progressBar}>
              <div style={styles.progressFill(progress)} />
            </div>
          )}
        </div>
      )}
    </div>
  );

  const renderResultPage = () => {
    if (!result) return (
      <div style={styles.container}>
        <div style={styles.emptyState}>
          <div style={{ fontSize: 48 }}>📊</div>
          <div style={{ marginTop: 12, fontWeight: 600 }}>まだ評価データがありません</div>
          <div style={{ marginTop: 6, fontSize: 13 }}>「評価」タブから姿勢解析を実行してください</div>
        </div>
      </div>
    );

    const r = result;
    return (
      <div style={styles.container}>
        {/* Overall Risk */}
        <div style={styles.card}>
          <div style={styles.acDisplay}>
            <div style={{ fontSize: 12, color: "#94A3B8", fontWeight: 600, letterSpacing: 2, marginBottom: 4 }}>
              OWAS アクションカテゴリ
            </div>
            <div style={styles.acNumber(r.overallRisk)}>AC{r.ac}</div>
            <div style={{ marginTop: 12 }}>
              <span style={styles.riskBadge(r.overallRisk)}>
                <span style={styles.riskCircle(r.overallRisk)} />
                {RISK_COLORS[r.overallRisk].label}
              </span>
            </div>
            <div style={{ fontSize: 12, color: "#94A3B8", marginTop: 12 }}>
              {r.taskName} ／ {r.loadKg}kg ／ {r.timestamp}
            </div>
          </div>
        </div>

        {/* Skeleton */}
        <div style={styles.card}>
          <div style={styles.sectionTitle}>🦴 骨格解析結果</div>
          <div style={styles.canvasContainer}>
            <img
              ref={imgRef}
              src={r.image}
              alt="analyzed"
              style={{ width: "100%", display: "block" }}
              onLoad={() => drawSkeleton(r)}
            />
            <canvas ref={canvasRef} style={styles.overlayCanvas} />
          </div>
        </div>

        {/* Joint Risk */}
        <div style={styles.card}>
          <div style={styles.sectionTitle}>🔬 部位別リスク評価</div>
          {r.jointAnalysis.map((j) => (
            <div key={j.name} style={styles.jointRow}>
              <div style={styles.jointDot(j.risk)} />
              <div style={styles.jointName}>{j.name}</div>
              <div style={styles.jointVal}>
                {Math.round(j.angle)}° ／ {j.moment.toFixed(1)} N·m
              </div>
            </div>
          ))}
          <button
            onClick={() => setShowDetail(!showDetail)}
            style={{
              marginTop: 12, background: "none", border: "1px solid #E2E8F0",
              borderRadius: 8, padding: "8px 16px", fontSize: 12, color: "#64748B",
              cursor: "pointer", fontFamily: font, width: "100%",
            }}
          >
            {showDetail ? "▲ 詳細データを閉じる" : "▼ 詳細データを表示（専門家向け）"}
          </button>
          {showDetail && (
            <table style={styles.detailTable}>
              <thead>
                <tr>
                  <th style={styles.th}>部位</th>
                  <th style={styles.th}>角度</th>
                  <th style={styles.th}>モーメント</th>
                  <th style={styles.th}>判定</th>
                </tr>
              </thead>
              <tbody>
                {r.jointAnalysis.map((j) => (
                  <tr key={j.name}>
                    <td style={styles.td}>{j.name}</td>
                    <td style={styles.td}>{Math.round(j.angle)}°</td>
                    <td style={styles.td}>{j.moment.toFixed(1)} N·m</td>
                    <td style={styles.td}>
                      <span style={{
                        color: RISK_COLORS[j.risk].bg,
                        fontWeight: 700,
                      }}>
                        {RISK_COLORS[j.risk].label}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={4} style={{ ...styles.td, fontSize: 11, color: "#94A3B8", paddingTop: 8 }}>
                    OWAS Code: 背部={r.owasCodes.backCode} 腕={r.owasCodes.armCode} 脚={r.owasCodes.legCode}
                  </td>
                </tr>
              </tfoot>
            </table>
          )}
        </div>

        {/* Advice */}
        <div style={styles.card}>
          <div style={styles.sectionTitle}>💡 改善アドバイス</div>
          <div style={styles.adviceBox}>
            {r.advice.map((a, i) => (
              <div key={i} style={{ marginBottom: i < r.advice.length - 1 ? 10 : 0 }}>{a}</div>
            ))}
          </div>
        </div>

        {/* CTA */}
        <div style={styles.ctaCard}>
          <div style={styles.ctaTitle}>🏥 専門家による詳細分析</div>
          <div style={styles.ctaText}>
            理学療法士が現場環境を直接評価し、<br />
            根本的な作業環境改善をご提案します
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 10, alignItems: "center" }}>
            <button style={styles.ctaBtn}>📞 環境改善コンサルティング</button>
            <button style={{ ...styles.ctaBtn, background: "#FDE68A", color: "#92400E" }}>
              📚 高齢労働者 怪我予防セミナー
            </button>
          </div>
          <div style={{ fontSize: 11, opacity: 0.5, marginTop: 16 }}>
            お問い合わせ: info@example.com
          </div>
        </div>
      </div>
    );
  };

  const renderHistoryPage = () => (
    <div style={styles.container}>
      <div style={styles.card}>
        <div style={styles.sectionTitle}>📋 評価履歴</div>
        {history.length === 0 ? (
          <div style={styles.emptyState}>
            <div style={{ fontSize: 48 }}>📂</div>
            <div style={{ marginTop: 12, fontWeight: 600 }}>履歴がありません</div>
            <div style={{ marginTop: 6, fontSize: 13 }}>評価を実行すると自動保存されます</div>
          </div>
        ) : (
          history.map((h) => (
            <div
              key={h.id}
              style={styles.historyItem}
              onClick={() => { setResult(h); setPage("result"); }}
            >
              <div style={styles.jointDot(h.overallRisk)} />
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 700, fontSize: 14 }}>{h.taskName}</div>
                <div style={{ fontSize: 11, color: "#94A3B8" }}>
                  {h.timestamp} ／ {h.loadKg}kg ／ AC{h.ac}
                </div>
              </div>
              <span style={styles.riskBadge(h.overallRisk)}>
                {RISK_COLORS[h.overallRisk].label}
              </span>
            </div>
          ))
        )}
      </div>

      {/* Compare */}
      {history.length >= 2 && (
        <div style={styles.card}>
          <div style={styles.sectionTitle}>📊 比較モード</div>
          <div style={{ fontSize: 13, color: "#64748B", marginBottom: 12 }}>
            2つの評価を選んで比較できます
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {history.slice(0, 6).map((h) => {
              const selected = compareItems.includes(h.id);
              return (
                <div
                  key={h.id}
                  onClick={() => {
                    if (selected) {
                      setCompareItems(compareItems.filter(id => id !== h.id));
                    } else if (compareItems.length < 2) {
                      setCompareItems([...compareItems, h.id]);
                    }
                  }}
                  style={{
                    ...styles.historyItem,
                    marginBottom: 0,
                    border: selected ? "2px solid #0EA5E9" : "1px solid #E2E8F0",
                    background: selected ? "#F0F9FF" : "#fff",
                  }}
                >
                  <input type="checkbox" checked={selected} readOnly style={{ accentColor: "#0EA5E9" }} />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>{h.taskName}</div>
                    <div style={{ fontSize: 11, color: "#94A3B8" }}>{h.timestamp}</div>
                  </div>
                  <span style={{ fontSize: 13, fontWeight: 800, color: RISK_COLORS[h.overallRisk].bg }}>
                    AC{h.ac}
                  </span>
                </div>
              );
            })}
          </div>
          {compareItems.length === 2 && (
            <div style={{ marginTop: 16 }}>
              <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 10, color: "#0F172A" }}>
                比較結果
              </div>
              <div style={styles.compareGrid}>
                {compareItems.map((id) => {
                  const item = history.find(h => h.id === id);
                  if (!item) return null;
                  return (
                    <div key={id} style={{
                      background: "#F8FAFC",
                      borderRadius: 12,
                      padding: 14,
                      textAlign: "center",
                      border: "1px solid #E2E8F0",
                    }}>
                      <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>{item.taskName}</div>
                      <div style={styles.acNumber(item.overallRisk)}>AC{item.ac}</div>
                      <div style={{ marginTop: 8 }}>
                        <span style={styles.riskBadge(item.overallRisk)}>
                          {RISK_COLORS[item.overallRisk].label}
                        </span>
                      </div>
                      <div style={{ marginTop: 10, fontSize: 11, color: "#64748B" }}>
                        {item.loadKg}kg
                      </div>
                      <div style={{ marginTop: 8 }}>
                        {item.jointAnalysis.map(j => (
                          <div key={j.name} style={{
                            display: "flex", justifyContent: "space-between",
                            fontSize: 11, padding: "3px 0", color: "#475569",
                          }}>
                            <span>{j.name}</span>
                            <span style={{ color: RISK_COLORS[j.risk].bg, fontWeight: 700 }}>
                              {Math.round(j.angle)}°
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div style={styles.app}>
      <link href="https://fonts.googleapis.com/css2?family=M+PLUS+Rounded+1c:wght@400;700;800;900&family=Noto+Sans+JP:wght@400;500;600;700;800&display=swap" rel="stylesheet" />

      {/* Header */}
      <div style={styles.header}>
        <div style={{
          position: "absolute", top: -40, right: -40,
          width: 120, height: 120, borderRadius: "50%",
          background: "rgba(56,189,248,0.12)",
        }} />
        <div style={{
          position: "absolute", bottom: -20, left: -20,
          width: 80, height: 80, borderRadius: "50%",
          background: "rgba(56,189,248,0.08)",
        }} />
        <h1 style={styles.headerTitle}>🦾 AI エルゴノミクス評価</h1>
        <div style={styles.headerSub}>AI Ergonomics Assessment Tool</div>
      </div>

      {/* Navigation */}
      <div style={styles.nav}>
        {[
          { id: "assess", label: "📸 評価", icon: "" },
          { id: "result", label: "📊 結果", icon: "" },
          { id: "history", label: "📋 履歴", icon: "" },
        ].map((tab) => (
          <button
            key={tab.id}
            style={styles.navBtn(page === tab.id)}
            onClick={() => setPage(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Content */}
      {page === "assess" && renderAssessPage()}
      {page === "result" && renderResultPage()}
      {page === "history" && renderHistoryPage()}

      {/* Footer */}
      <div style={{
        textAlign: "center",
        padding: "24px 16px 40px",
        fontSize: 11,
        color: "#94A3B8",
        lineHeight: 1.8,
      }}>
        ※ 本アプリはAIによる簡易評価ツールです。<br />
        正確な評価には専門家による分析をお勧めします。<br />
        © 2026 AI Ergonomics Assessment
      </div>
    </div>
  );
}
