import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { ArrowCounterClockwise, DownloadSimple, Pause, Play } from "@phosphor-icons/react";
import { t } from "../lib/settings.js";
import { safePublicHttpsUrl } from "../lib/url-safety.js";

function disposeObjectTree(root) {
  if (!root) return;
  root.traverse((node) => {
    if (node.geometry) node.geometry.dispose();
    const materials = Array.isArray(node.material) ? node.material : node.material ? [node.material] : [];
    for (const mat of materials) {
      for (const value of Object.values(mat)) {
        if (value && typeof value.dispose === "function") {
          value.dispose();
        }
      }
      mat.dispose();
    }
  });
}

export function Viewer3D({ glbUrl, cached = false, language = "en" }) {
  const safeGlbUrl = safePublicHttpsUrl(glbUrl);
  const mountRef = useRef(null);
  const controlsRef = useRef(null);
  const cameraRef = useRef(null);
  const [autoSpin, setAutoSpin] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const autoSpinRef = useRef(autoSpin);

  useEffect(() => {
    autoSpinRef.current = autoSpin;
    if (controlsRef.current) {
      controlsRef.current.autoRotate = autoSpin;
    }
  }, [autoSpin]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container || !glbUrl) return undefined;
    if (!safeGlbUrl) {
      setError(t(language, "klozt.meshError"));
      setLoading(false);
      return undefined;
    }

    let disposed = false;
    let rafId = null;
    let loadedModel = null;

    setLoading(true);
    setError("");

    const width = Math.max(container.clientWidth || 300, 120);
    const height = Math.max(container.clientHeight || 360, 180);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#F3EFE6");

    const camera = new THREE.PerspectiveCamera(36, width / height, 0.05, 100);
    camera.position.set(0, 0.35, 3.1);
    cameraRef.current = camera;

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
    } catch {
      setError(t(language, "klozt.webglError"));
      setLoading(false);
      return undefined;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    container.replaceChildren(renderer.domElement);

    // warm off-white archival gallery 3-point lighting matching klozt's crumpled beige-white paper palette
    const hemi = new THREE.HemisphereLight("#fffdf8", "#e1dbd0", 1.45);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight("#fffdf8", 1.7);
    keyLight.position.set(2.5, 4.0, 3.2);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight("#fbf9f4", 0.85);
    fillLight.position.set(-2.8, 1.5, 2.0);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight("#dfd8cc", 0.9);
    rimLight.position.set(0, 2.2, -3.5);
    scene.add(rimLight);

    // subtle graphite archival turntable ring
    const ringGeo = new THREE.RingGeometry(0.72, 0.74, 64);
    const ringMat = new THREE.MeshBasicMaterial({
      color: "#9F988C",
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.55,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = -0.88;
    scene.add(ring);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.enablePan = false;
    controls.minDistance = 1.4;
    controls.maxDistance = 6.0;
    controls.target.set(0, 0, 0);
    controls.autoRotate = autoSpinRef.current;
    controls.autoRotateSpeed = 2.2;
    controls.update();
    controlsRef.current = controls;

    const loader = new GLTFLoader();
    loader.setCrossOrigin("anonymous");
    loader.load(
      safeGlbUrl,
      (gltf) => {
        if (disposed) {
          disposeObjectTree(gltf.scene);
          return;
        }
        const root = gltf.scene;
        const box = new THREE.Box3().setFromObject(root);
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        const maxDim = Math.max(size.x, size.y, size.z, 0.001);
        const scale = 1.7 / maxDim;

        root.scale.setScalar(scale);
        root.position.set(-center.x * scale, -center.y * scale, -center.z * scale);

        const fittedBox = new THREE.Box3().setFromObject(root);
        ring.position.y = fittedBox.min.y - 0.03;

        scene.add(root);
        loadedModel = root;
        setLoading(false);
      },
      undefined,
      (loadError) => {
        if (disposed) return;
        setError(loadError?.message || t(language, "klozt.meshError"));
        setLoading(false);
      },
    );

    const resizeObserver = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect || rect.width < 10 || rect.height < 10) return;
      camera.aspect = rect.width / rect.height;
      camera.updateProjectionMatrix();
      renderer.setSize(rect.width, rect.height);
    });
    resizeObserver.observe(container);

    const animate = () => {
      if (disposed) return;
      rafId = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      disposed = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      controls.dispose();
      controlsRef.current = null;
      cameraRef.current = null;
      disposeObjectTree(loadedModel);
      ringGeo.dispose();
      ringMat.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [glbUrl, language, safeGlbUrl]);

  const handleResetView = () => {
    if (!cameraRef.current || !controlsRef.current) return;
    cameraRef.current.position.set(0, 0.35, 3.1);
    controlsRef.current.target.set(0, 0, 0);
    controlsRef.current.update();
  };

  return (
    <div className="relative w-full h-full bg-surface-subtle overflow-hidden">
      <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />

      {loading && (
        <div
          role="status"
          className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-surface-subtle/90"
        >
          <div className="w-16 h-1 bg-surface overflow-hidden">
            <div className="h-full w-1/2 bg-primary animate-pulse" />
          </div>
          <span className="font-mono text-[11px] text-muted">{t(language, "klozt.loading3d")}</span>
        </div>
      )}

      {error && (
        <div className="absolute inset-0 flex items-center justify-center p-4 bg-surface-subtle">
          <p className="font-mono text-xs text-destructive text-center" role="alert">
            {error}
          </p>
        </div>
      )}

      {!loading && !error && (
        <>
          <div className="absolute top-2 left-2 flex items-center gap-1.5">
            <span className="font-mono rounded-sm bg-surface-subtle/90 border border-border px-2 py-0.5 text-[10px] text-foreground">
              360° 3d
            </span>
            {cached && (
              <span className="font-mono rounded-sm bg-surface-subtle/90 border border-border px-2 py-0.5 text-[10px] text-muted">
                {t(language, "scan.cached")}
              </span>
            )}
          </div>

          <div className="absolute top-2 right-2 flex items-center gap-1">
            <button
              type="button"
              onClick={() => setAutoSpin((s) => !s)}
              title={autoSpin ? "pause rotation" : "auto-spin 360°"}
              className="inline-flex items-center justify-center h-6 w-6 rounded-sm bg-surface-subtle/90 border border-border text-foreground hover:border-foreground cursor-pointer"
            >
              {autoSpin ? <Pause size={11} aria-hidden="true" /> : <Play size={11} aria-hidden="true" />}
            </button>
            <button
              type="button"
              onClick={handleResetView}
              title="reset camera"
              className="inline-flex items-center justify-center h-6 w-6 rounded-sm bg-surface-subtle/90 border border-border text-foreground hover:border-foreground cursor-pointer"
            >
              <ArrowCounterClockwise size={11} aria-hidden="true" />
            </button>
            {safeGlbUrl && (
              <a
                href={safeGlbUrl}
                download="klozt-look-3d.glb"
                target="_blank"
                rel="noopener noreferrer"
                title="download .glb"
                className="inline-flex items-center justify-center h-6 w-6 rounded-sm bg-surface-subtle/90 border border-border text-foreground hover:border-foreground"
              >
                <DownloadSimple size={11} aria-hidden="true" />
              </a>
            )}
          </div>

          <span className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 font-mono text-[9.5px] text-muted/85 bg-surface-subtle/75 px-2 py-0.5 rounded-sm whitespace-nowrap">
            {t(language, "klozt.dragRotate")}
          </span>
        </>
      )}
    </div>
  );
}
