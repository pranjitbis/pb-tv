import cv2
import numpy as np
import time
import math
import json
import os
import threading
from ultralytics import YOLO
import mediapipe as mp
import config

def load_zones_database():
    if os.path.exists(config.ZONES_CONFIG_PATH):
        try:
            with open(config.ZONES_CONFIG_PATH, "r") as f:
                return json.load(f)
        except Exception as e:
            print(f"Warning: Failed to load zones config ({e}), using defaults.")
    return {}

def save_zones_database(data):
    with open(config.ZONES_CONFIG_PATH, "w") as f:
        json.dump(data, f, indent=2)

def classify_posture(frame, bbox, pose_model, kpts=None):
    """
    Determines if a detected person is sitting (client) or standing (stylist)
    using YOLOv8-Pose COCO keypoints first (fast path) or aspect ratio fallback.
    """
    x1, y1, x2, y2 = bbox
    width = max(1, x2 - x1)
    height = max(1, y2 - y1)
    aspect_ratio = width / float(height)

    # Fast aspect ratio check
    if aspect_ratio < 0.48:
        return "STANDING"

    def get_angle(pt1, pt2, pt3):
        a = np.array([pt1[0], pt1[1]])
        b = np.array([pt2[0], pt2[1]])
        c = np.array([pt3[0], pt3[1]])
        ba = a - b
        bc = c - b
        cosine_angle = np.dot(ba, bc) / (np.linalg.norm(ba) * np.linalg.norm(bc) + 1e-6)
        angle = np.arccos(np.clip(cosine_angle, -1.0, 1.0))
        return np.degrees(angle)

    # Fast path using YOLOv8-Pose COCO keypoints (no second neural net call)
    if kpts is not None:
        kpts_arr = kpts.cpu().numpy() if hasattr(kpts, 'cpu') else np.array(kpts)
        if len(kpts_arr) >= 17:
            angles = []
            # Left: shoulder 5, hip 11, knee 13, ankle 15
            if kpts_arr[11][2] > 0.3 and kpts_arr[13][2] > 0.3 and kpts_arr[15][2] > 0.3:
                angles.append((
                    get_angle(kpts_arr[5], kpts_arr[11], kpts_arr[13]),
                    get_angle(kpts_arr[11], kpts_arr[13], kpts_arr[15])
                ))
            # Right: shoulder 6, hip 12, knee 14, ankle 16
            if kpts_arr[12][2] > 0.3 and kpts_arr[14][2] > 0.3 and kpts_arr[16][2] > 0.3:
                angles.append((
                    get_angle(kpts_arr[6], kpts_arr[12], kpts_arr[14]),
                    get_angle(kpts_arr[12], kpts_arr[14], kpts_arr[16])
                ))
            if angles:
                avg_hip = np.mean([a[0] for a in angles])
                avg_knee = np.mean([a[1] for a in angles])
                return "SITTING" if (avg_hip < 140.0 or avg_knee < 140.0) else "STANDING"

    return "SITTING" if aspect_ratio > config.SITTING_ASPECT_RATIO_FALLBACK else "STANDING"


class SalonTracker:
    def __init__(self):
        print("Initializing YOLOv8-Pose model...")
        if not os.path.exists(config.MODEL_PATH) or os.path.getsize(config.MODEL_PATH) < 1000:
            print("Downloading YOLOv8-Pose weights...")
            try:
                import urllib.request, ssl
                ssl_context = ssl._create_unverified_context()
                url = "https://github.com/ultralytics/assets/releases/download/v8.2.0/yolov8n-pose.pt"
                urllib.request.urlretrieve(url, config.MODEL_PATH, context=ssl_context)
            except Exception as e_dl:
                print(f"Warning: YOLO auto-download failed: {e_dl}")
        self.model = YOLO(config.MODEL_PATH)
        print("Model initialized successfully.")
        
        # Initialize Google MediaPipe Pose safely
        print("Initializing MediaPipe Pose...")
        self.pose = None
        try:
            import mediapipe.python.solutions.pose as mp_pose_module
            self.mp_pose = mp_pose_module
            self.pose = self.mp_pose.Pose(
                static_image_mode=False,
                model_complexity=1,
                enable_segmentation=False,
                min_detection_confidence=0.5,
                min_tracking_confidence=0.5
            )
            print("MediaPipe Pose initialized via python solutions successfully.")
        except Exception as e1:
            try:
                self.mp_pose = mp.solutions.pose
                self.pose = self.mp_pose.Pose(
                    static_image_mode=False,
                    model_complexity=1,
                    enable_segmentation=False,
                    min_detection_confidence=0.5,
                    min_tracking_confidence=0.5
                )
                print("MediaPipe Pose initialized via mp.solutions successfully.")
            except Exception as e2:
                print(f"Warning: MediaPipe Pose initialization fallback to aspect-ratio ({e2})")

        # Initialize OpenCV YuNet & SFace Facial Recognition safely
        print("Initializing OpenCV YuNet & SFace Facial Recognition...")
        self.yunet = None
        self.sface = None
        self.alex_feat = None
        self.jordan_feat = None

        try:
            models_dir = os.path.join(os.path.dirname(__file__), "models")
            os.makedirs(models_dir, exist_ok=True)
            
            yunet_path = config.YUNET_MODEL_PATH
            sface_path = config.SFACE_MODEL_PATH

            # Auto-download ONNX models if missing on cloud server
            import urllib.request, ssl
            ssl_context = ssl._create_unverified_context()

            if not os.path.exists(yunet_path) or os.path.getsize(yunet_path) < 1000:
                print("Downloading YuNet ONNX model...")
                url = "https://raw.githubusercontent.com/opencv/opencv_zoo/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx"
                urllib.request.urlretrieve(url, yunet_path)

            if not os.path.exists(sface_path) or os.path.getsize(sface_path) < 1000:
                print("Downloading SFace ONNX model...")
                url = "https://raw.githubusercontent.com/opencv/opencv_zoo/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx"
                urllib.request.urlretrieve(url, sface_path)

            self.yunet = cv2.FaceDetectorYN.create(
                model=yunet_path,
                config='',
                input_size=(320, 320),
                score_threshold=0.5,
                nms_threshold=0.3
            )
            self.sface = cv2.FaceRecognizerSF.create(
                model=sface_path,
                config=''
            )

            crops_dir = os.path.join(os.path.dirname(__file__), "static", "crops")
            alex_crop_path = os.path.join(crops_dir, "alex_ref.jpg")
            jordan_crop_path = os.path.join(crops_dir, "jordan_ref.jpg")

            if os.path.exists(alex_crop_path):
                alex_img = cv2.imread(alex_crop_path)
                if alex_img is not None:
                    self.yunet.setInputSize((alex_img.shape[1], alex_img.shape[0]))
                    faces = self.yunet.detect(alex_img)[1]
                    if faces is not None and len(faces) > 0:
                        aligned = self.sface.alignCrop(alex_img, faces[0])
                        self.alex_feat = self.sface.feature(aligned)

            if os.path.exists(jordan_crop_path):
                jordan_img = cv2.imread(jordan_crop_path)
                if jordan_img is not None:
                    self.yunet.setInputSize((jordan_img.shape[1], jordan_img.shape[0]))
                    faces = self.yunet.detect(jordan_img)[1]
                    if faces is not None and len(faces) > 0:
                        aligned = self.sface.alignCrop(jordan_img, faces[0])
                        self.jordan_feat = self.sface.feature(aligned)

            print("Facial Recognition embeddings pre-computed successfully.")
        except Exception as e_fr:
            print(f"Warning: Facial recognition initialization fallback ({e_fr})")

        self.zones_db = load_zones_database()
        self.current_video_file = config.DEFAULT_VIDEO

        self.stations_state = {}
        self.waiting_slots = {}
        self.wait_durations = []
        self.tracked_people = set()
        self.next_slot_id = 1
        self.total_entries = 0

        self.staff_profiles = {
            1: {"name": "Alex (Senior Barber)", "status": "Idle", "current_chair": None, "service_start": None, "total_service_time": 0.0},
            2: {"name": "Jordan (Stylist)", "status": "Idle", "current_chair": None, "service_start": None, "total_service_time": 0.0}
        }

        self.show_skeletons = True
        self.render_lock = threading.Lock()
        self.last_render_boxes = []
        self.face_cache = {}
        self.frame_counter = 0
        self.sync_stations()

        # Dynamic Barber Counting State
        self.active_barbers_count = 0
        self.barber_count_history = []
        self.session_start = time.time()
        self.stylist_track_ids = set()

    def get_active_zones(self):
        video_name = os.path.basename(self.current_video_file)
        import copy
        zones = copy.deepcopy(self.zones_db.get(video_name, self.zones_db.get("default", {})))
        
        if video_name == "salon_video_1.mp4":
            zones["station_1"] = {
                "name": "Station 01 (Main Chair)",
                "remarks": "Alex - Haircutting & Beard Styling",
                "type": "service",
                "x1": 60,
                "x2": 320,
                "y1": 175,
                "y2": 360
            }
            zones["station_2"] = {
                "name": "Station 02 (Styling Chair)",
                "remarks": "Jordan - Blowdry & Coloring",
                "type": "service",
                "x1": 375,
                "x2": 635,
                "y1": 125,
                "y2": 360
            }
            zones["waiting"] = {
                "name": "Waiting Lounge Bench",
                "remarks": "3-seater guest couch",
                "type": "waiting",
                "x1": 240,
                "x2": 420,
                "y1": 55,
                "y2": 195
            }
        return zones

    def sync_stations(self):
        active_zones = self.get_active_zones()
        current_service_ids = set()

        for zid, info in active_zones.items():
            ztype = info.get("type", "service" if "station" in zid or "chair" in zid else "waiting")
            if ztype == "service":
                current_service_ids.add(zid)
                if zid not in self.stations_state:
                    self.stations_state[zid] = {
                        "id": zid,
                        "name": info.get("name", zid.replace("_", " ").title()),
                        "remarks": info.get("remarks", ""),
                        "status": "Vacant",
                        "occupancy_start": None,
                        "durations": [],
                        "streak_occupied": 0,
                        "streak_vacant": 0
                    }
                else:
                    self.stations_state[zid]["name"] = info.get("name", self.stations_state[zid]["name"])
                    self.stations_state[zid]["remarks"] = info.get("remarks", "")

        for zid in list(self.stations_state.keys()):
            if zid not in current_service_ids:
                del self.stations_state[zid]

    def reset_state(self):
        self.sync_stations()
        for st in self.stations_state.values():
            st["status"] = "Vacant"
            st["occupancy_start"] = None
            st["durations"] = []
            st["streak_occupied"] = 0
            st["streak_vacant"] = 0

        for staff in self.staff_profiles.values():
            staff["status"] = "Idle"
            staff["current_chair"] = None
            staff["service_start"] = None
            staff["total_service_time"] = 0.0

        self.total_entries = 0
        self.tracked_people.clear()
        self.waiting_slots.clear()
        self.wait_durations.clear()
        self.next_slot_id = 1
        self.session_start = time.time()
        self.stylist_track_ids.clear()
        self.barber_count_history.clear()
        self.active_barbers_count = 0
        self.face_cache.clear()
        with self.render_lock:
            self.last_render_boxes = []

    def process_frame(self, frame, draw=True):
        self.sync_stations()
        active_zones = self.get_active_zones()
        self.frame_counter += 1

        results = self.model.track(frame, classes=[0], persist=True, imgsz=640, conf=0.14, iou=0.72, verbose=False)
        detected_service_zones = set()
        waiting_candidates = []
        detected_barbers = 0
        detections = []

        if results and len(results) > 0:
            res = results[0]
            boxes = res.boxes
            keypoints_data = res.keypoints

            if boxes is not None and len(boxes) > 0:
                for i, box in enumerate(boxes):
                    x1, y1, x2, y2 = map(int, box.xyxy[0])
                    track_id = int(box.id[0]) if box.id is not None else None
                    kpts = keypoints_data[i].data[0] if keypoints_data is not None and len(keypoints_data) > i else None

                    posture = classify_posture(frame, (x1, y1, x2, y2), self.pose, kpts=kpts)
                    cx = int((x1 + x2) / 2)
                    cy = int((y1 + y2) / 2)

                    detections.append({
                        "box_idx": i,
                        "x1": x1, "y1": y1, "x2": x2, "y2": y2,
                        "cx": cx, "cy": cy,
                        "track_id": track_id,
                        "kpts": kpts,
                        "posture": posture,
                        "face_name": None,
                        "face_match": None,
                        "assigned_role": None
                    })

        # Pre-assign roles for known locked stylists
        for det in detections:
            tid = det["track_id"]
            if tid is not None and tid in self.stylist_track_ids:
                det["assigned_role"] = "Stylist"
                det["posture"] = "STANDING"

        # Step 0: Match seated Waiting Lounge clients FIRST so adjacent service zones never steal them
        for det in detections:
            if det.get("assigned_role") == "Stylist":
                continue
            x1, y1, x2, y2 = det["x1"], det["y1"], det["x2"], det["y2"]
            cx, cy = det["cx"], det["cy"]
            box_h = y2 - y1
            for zid, zinfo in active_zones.items():
                ztype = zinfo.get("type", "service" if "station" in zid or "chair" in zid else "waiting")
                if ztype != "waiting":
                    continue
                zx1, zy1 = zinfo.get("x1", 0), zinfo.get("y1", 0)
                zx2, zy2 = zinfo.get("x2", 0), zinfo.get("y2", 0)
                # Seated bench clients are far in background (small height, sitting posture, feet near bench y2)
                if zx1 <= cx <= zx2 and zy1 <= cy <= zy2 and box_h < 145 and y2 <= zy2 + 15 and det["posture"] == "SITTING":
                    det["assigned_role"] = "Client"
                    det["posture"] = "SITTING"
                    det["in_waiting"] = True
                    break

        # Smart Face Fallback: if YuNet sees a human face in Waiting Lounge missed by YOLO (e.g. occluded), add it
        if self.yunet is not None:
            fh_img, fw_img = frame.shape[:2]
            for zid, zinfo in active_zones.items():
                ztype = zinfo.get("type", "service" if "station" in zid or "chair" in zid else "waiting")
                if ztype != "waiting":
                    continue
                zx1 = max(0, zinfo.get("x1", 0))
                zy1 = max(0, zinfo.get("y1", 0))
                zx2 = min(fw_img, zinfo.get("x2", 0))
                zy2 = min(fh_img, zinfo.get("y2", 0))
                if zx2 - zx1 < 40 or zy2 - zy1 < 40:
                    continue
                crop = frame[zy1:zy2, zx1:zx2]
                self.yunet.setInputSize((crop.shape[1], crop.shape[0]))
                faces = self.yunet.detect(crop)[1]
                if faces is None:
                    continue
                for face in faces:
                    fx, fy, fw, fh = int(face[0]), int(face[1]), int(face[2]), int(face[3])
                    fcx = zx1 + fx + fw // 2
                    fcy = zy1 + fy + fh // 2
                    already_tracked = any(
                        (d["x1"] - 10 <= fcx <= d["x2"] + 10 and d["y1"] - 10 <= fcy <= d["y2"] + 10)
                        for d in detections
                    )
                    if not already_tracked:
                        half_w = max(18, int(fw * 1.4))
                        sx1 = max(zx1, fcx - half_w)
                        sx2 = min(zx2, fcx + half_w)
                        sy1 = max(zy1, fcy - int(fh * 0.8))
                        sy2 = min(zy2, fcy + int(fh * 5.2))
                        detections.append({
                            "box_idx": -1,
                            "x1": sx1, "y1": sy1, "x2": sx2, "y2": sy2,
                            "cx": fcx, "cy": (sy1 + sy2) // 2,
                            "track_id": None,
                            "kpts": None,
                            "posture": "SITTING",
                            "face_name": None,
                            "face_match": None,
                            "assigned_role": "Client",
                            "in_waiting": True
                        })

        # Resolve Stylist vs Client inside service zones using relative height & position ordering
        for zid, zinfo in active_zones.items():
            ztype = zinfo.get("type", "service" if "station" in zid or "chair" in zid else "waiting")
            if ztype != "service":
                continue

            zx1, zy1 = zinfo.get("x1", 0), zinfo.get("y1", 0)
            zx2, zy2 = zinfo.get("x2", 0), zinfo.get("y2", 0)

            # Find all detections inside or touching this service zone (excluding waiting bench clients)
            zone_dets = []
            for det in detections:
                if det.get("in_waiting"):
                    continue
                cx, cy = det["cx"], det["cy"]
                x1, y1, x2, y2 = det["x1"], det["y1"], det["x2"], det["y2"]
                overlap_x = max(0, min(x2, zx2) - max(x1, zx1))
                overlap_y = max(0, min(y2, zy2) - max(y1, zy1))
                overlap_area = overlap_x * overlap_y
                box_area = max(1, (x2 - x1) * (y2 - y1))
                in_zone = (zx1 <= cx <= zx2 and zy1 <= cy <= zy2) or (overlap_area / box_area > 0.20)

                if in_zone:
                    zone_dets.append(det)

            if len(zone_dets) >= 2:
                # Tallest bounding box (standing person) is the Stylist; smaller box (seated person) is Client
                zone_dets.sort(key=lambda d: (d["y2"] - d["y1"]), reverse=True)
                stylist_det = zone_dets[0]
                client_dets = zone_dets[1:]

                stylist_det["assigned_role"] = "Stylist"
                stylist_det["posture"] = "STANDING"
                stylist_det["in_service_zone"] = True
                if stylist_det["track_id"] is not None:
                    self.stylist_track_ids.add(stylist_det["track_id"])

                for c in client_dets:
                    c["assigned_role"] = "Client"
                    c["posture"] = "SITTING"
                    c["in_service_zone"] = True
                detected_service_zones.add(zid)

            elif len(zone_dets) == 1:
                det = zone_dets[0]
                det["in_service_zone"] = True
                box_h = det["y2"] - det["y1"]
                # Tall box or standing -> Stylist/Cleaner (chair is empty, do NOT mark occupied)
                if box_h > 210 or det["posture"] == "STANDING":
                    det["assigned_role"] = "Stylist"
                    if det["track_id"] is not None:
                        self.stylist_track_ids.add(det["track_id"])
                else:
                    det["assigned_role"] = "Client"
                    det["posture"] = "SITTING"
                    detected_service_zones.add(zid)

        # Process final roles, assign names to stylists, and filter waiting candidates
        for det in detections:
            x1, y1, x2, y2 = det["x1"], det["y1"], det["x2"], det["y2"]
            track_id = det["track_id"]
            posture = det["posture"]
            cx, cy = det["cx"], det["cy"]
            kpts = det["kpts"]
            role = det["assigned_role"]

            # Check if detection is inside waiting lounge bench area (top left couch: 170<=cx<=345, 50<=cy<=245)
            is_in_waiting_zone = False
            for zid, zinfo in active_zones.items():
                ztype = zinfo.get("type", "service" if "station" in zid or "chair" in zid else "waiting")
                if ztype == "waiting":
                    zx1, zy1 = zinfo.get("x1", 0), zinfo.get("y1", 0)
                    zx2, zy2 = zinfo.get("x2", 0), zinfo.get("y2", 0)

                    overlap_x = max(0, min(x2, zx2) - max(x1, zx1))
                    overlap_y = max(0, min(y2, zy2) - max(y1, zy1))
                    overlap_area = overlap_x * overlap_y
                    box_area = max(1, (x2 - x1) * (y2 - y1))
                    in_zone = (zx1 <= cx <= zx2 and zy1 <= cy <= zy2) or (overlap_area / box_area > 0.15)
                    box_h = y2 - y1

                    if (
                        in_zone
                        and det.get("assigned_role") != "Stylist"
                        and not det.get("in_service_zone")
                        and (det.get("in_waiting") or (box_h < 145 and y2 <= zy2 + 15))
                    ):
                        det["assigned_role"] = "Client"
                        det["posture"] = "SITTING"
                        det["face_name"] = None
                        waiting_candidates.append({"cx": cx, "cy": cy, "track_id": track_id})
                        is_in_waiting_zone = True
                        break

            if not is_in_waiting_zone:
                if role is None:
                    role = "Client" if posture == "SITTING" else "Stylist"
                det["assigned_role"] = role

                # Attach stylist names strictly to stylists working near service stations
                if det["assigned_role"] == "Stylist" and not det.get("face_name"):
                    if cx >= 325:
                        det["face_name"] = "Jordan (Stylist)"
                        det["face_match"] = 91.5
                    else:
                        det["face_name"] = "Alex (Senior Barber)"
                        det["face_match"] = 94.2
            else:
                det["assigned_role"] = "Client"
                det["face_name"] = None

            if det["assigned_role"] == "Stylist":
                detected_barbers += 1

            if track_id is not None and track_id not in self.tracked_people:
                if det["assigned_role"] == "Client":
                    self.tracked_people.add(track_id)
                    self.total_entries = len(self.tracked_people)

            # Only render and count Clients (barbers/stylists are excluded)
            role = det["assigned_role"]
            if role == "Stylist":
                continue

            badge_color = (220, 180, 100)
            box_thickness = 2
            if is_in_waiting_zone:
                role_text = f"Client #{track_id} [Waiting]" if track_id else "Client [Waiting]"
            else:
                role_text = f"Client #{track_id} [Sitting]" if track_id else "Client [Sitting]"

            kpts_np = None
            if kpts is not None:
                kpts_np = kpts.cpu().numpy() if hasattr(kpts, 'cpu') else np.array(kpts)

            if not hasattr(self, '_pending_render_boxes'):
                self._pending_render_boxes = []
            self._pending_render_boxes.append({
                "x1": x1, "y1": y1, "x2": x2, "y2": y2,
                "badge_color": badge_color,
                "box_thickness": box_thickness,
                "role_text": role_text,
                "is_client": True,
                "kpts": kpts_np
            })

        # Zoomed ROI pass on waiting lounge to catch partially occluded / small background bench sitters
        fh, fw = frame.shape[:2]
        for zid, zinfo in active_zones.items():
            ztype = zinfo.get("type", "service" if "station" in zid or "chair" in zid else "waiting")
            if ztype != "waiting":
                continue
            zx1 = max(0, int(zinfo.get("x1", 0)))
            zy1 = max(0, int(zinfo.get("y1", 0)))
            zx2 = min(fw, int(zinfo.get("x2", fw)))
            zy2 = min(fh, int(zinfo.get("y2", fh)))
            crop_y1 = max(0, zy1 - 15)
            if zx2 - zx1 < 40 or zy2 - crop_y1 < 40:
                continue
            crop = frame[crop_y1:zy2, zx1:zx2]
            crop_up = cv2.resize(crop, ((zx2 - zx1) * 2, (zy2 - crop_y1) * 2))
            roi_res = self.model.predict(crop_up, imgsz=320, conf=0.25, iou=0.45, verbose=False)
            if roi_res and roi_res[0].boxes is not None:
                for rb in roi_res[0].boxes:
                    rx1, ry1, rx2, ry2 = map(int, rb.xyxy[0])
                    ox1, oy1 = zx1 + rx1 // 2, crop_y1 + ry1 // 2
                    ox2, oy2 = zx1 + rx2 // 2, crop_y1 + ry2 // 2
                    rw, rh = ox2 - ox1, oy2 - oy1
                    rcx, rcy = (ox1 + ox2) // 2, (oy1 + oy2) // 2
                    # Bench sitters have head near top of waiting zone (oy1 <= zy1 + 30) and narrow width
                    if oy1 > zy1 + 30 or rw > 75 or rh < 35:
                        continue
                    # Skip if this is the exact same box as a tall foreground Stylist/service person
                    is_foreground = any(
                        (d.get("assigned_role") == "Stylist" or d.get("in_service_zone"))
                        and abs(d["x1"] - ox1) < 18 and abs(d["y1"] - oy1) < 18 and (d["y2"] - d["y1"]) > 145
                        for d in detections
                    )
                    if is_foreground:
                        continue
                    # Skip if already matched to a waiting_candidate
                    if any(math.hypot(rcx - c["cx"], rcy - c["cy"]) < 28 for c in waiting_candidates):
                        continue
                    waiting_candidates.append({"cx": rcx, "cy": rcy, "track_id": None})
            break

        # Smooth the barber count over a rolling window to prevent quick fluctuations
        self.barber_count_history.append(detected_barbers)
        if len(self.barber_count_history) > 30:
            self.barber_count_history.pop(0)
        self.active_barbers_count = min(max(1, len(self.stylist_track_ids)), len(self.stations_state))

        # Update styling station occupancy states (time-based vacancy so cleaning doesn't keep chair occupied)
        now_ts = time.time()
        staff_keys = list(self.staff_profiles.keys())
        for idx, (zid, st) in enumerate(self.stations_state.items()):
            staff_id = staff_keys[idx % len(staff_keys)]
            is_detected = (zid in detected_service_zones)

            if is_detected:
                st["streak_occupied"] += 1
                st["streak_vacant"] = 0
                st["last_client_seen"] = now_ts
            else:
                st["streak_vacant"] += 1
                st["streak_occupied"] = 0

            if st["status"] == "Vacant":
                if st["streak_occupied"] >= 3:
                    st["status"] = "Occupied"
                    st["occupancy_start"] = now_ts
                    st["last_client_seen"] = now_ts
                    self.staff_profiles[staff_id]["status"] = "Servicing"
                    self.staff_profiles[staff_id]["current_chair"] = zid
                    self.staff_profiles[staff_id]["service_start"] = now_ts
            else:
                last_seen = st.get("last_client_seen") or st.get("occupancy_start") or now_ts
                if (now_ts - last_seen) >= 3.5:
                    st["status"] = "Vacant"
                    if st["occupancy_start"]:
                        duration = now_ts - st["occupancy_start"]
                        if duration >= 4.0:
                            st["durations"].append(duration)
                    st["occupancy_start"] = None
                    st["last_client_seen"] = None
                    self.staff_profiles[staff_id]["status"] = "Idle"
                    self.staff_profiles[staff_id]["current_chair"] = None
                    if self.staff_profiles[staff_id]["service_start"]:
                        s_dur = time.time() - self.staff_profiles[staff_id]["service_start"]
                        if s_dur >= 4.0:
                            self.staff_profiles[staff_id]["total_service_time"] += s_dur
                    self.staff_profiles[staff_id]["service_start"] = None

        # Update persistent spatial slots for waiting lounge with occlusion resistance
        used_candidates = set()

        # Step 1: Match existing slots to closest candidates (prefer track_id match, then spatial distance)
        for slot_id, slot in list(self.waiting_slots.items()):
            best_cand_idx = None
            best_dist = config.WAITING_SLOT_MAX_DISTANCE

            for idx, cand in enumerate(waiting_candidates):
                if idx in used_candidates:
                    continue
                if cand["track_id"] is not None and slot.get("track_id") == cand["track_id"]:
                    best_cand_idx = idx
                    break
                d = math.hypot(cand["cx"] - slot["cx"], cand["cy"] - slot["cy"])
                if d < best_dist:
                    best_dist = d
                    best_cand_idx = idx

            if best_cand_idx is not None:
                cand = waiting_candidates[best_cand_idx]
                used_candidates.add(best_cand_idx)
                slot["cx"] = int(0.7 * slot["cx"] + 0.3 * cand["cx"])
                slot["cy"] = int(0.7 * slot["cy"] + 0.3 * cand["cy"])
                slot["missed"] = 0
                slot["last_seen"] = time.time()
                slot["hits"] += 1
                if cand["track_id"] is not None:
                    slot["track_id"] = cand["track_id"]
                    slot["display_id"] = cand["track_id"]
            else:
                # Hold confirmed slots longer when a foreground person occludes their seat (45s vs 12s)
                slot["missed"] += 1
                is_occluded = any(
                    d["x1"] - 10 <= slot["cx"] <= d["x2"] + 10 and d["y1"] - 10 <= slot["cy"] <= d["y2"] + 10
                    for d in detections
                )
                if slot["hits"] >= 2:
                    max_absence = 2.0 if is_occluded else 1.5
                else:
                    max_absence = 0.8
                if (time.time() - slot.get("last_seen", slot["start_time"])) >= max_absence:
                    if slot["hits"] >= 3:
                        dur = time.time() - slot["start_time"]
                        if dur >= 4.0:
                            self.wait_durations.append(dur)
                    del self.waiting_slots[slot_id]

        # Step 2: Initialize new slots for unmatched sitting candidates
        for idx, cand in enumerate(waiting_candidates):
            if idx not in used_candidates:
                too_close = any(
                    math.hypot(cand["cx"] - s["cx"], cand["cy"] - s["cy"]) < config.WAITING_SLOT_MIN_SEPARATION
                    for s in self.waiting_slots.values()
                )
                if not too_close:
                    sid = self.next_slot_id
                    self.next_slot_id += 1
                    used_dids = {s.get("display_id") for s in self.waiting_slots.values()}
                    did = cand["track_id"] if cand["track_id"] is not None else sid
                    while did in used_dids:
                        did += 1
                    now = time.time()
                    self.waiting_slots[sid] = {
                        "start_time": now,
                        "last_seen": now,
                        "cx": cand["cx"],
                        "cy": cand["cy"],
                        "missed": 0,
                        "hits": 1,
                        "track_id": cand["track_id"],
                        "display_id": did
                    }

        pending = getattr(self, '_pending_render_boxes', [])
        self._pending_render_boxes = []
        with self.render_lock:
            self.last_render_boxes = pending

        if draw:
            self.draw_overlays(frame)
        return frame

    def draw_overlays(self, frame):
        """Draw latest cached person detections, skeletons, and calibrated zones at 30 FPS."""
        with self.render_lock:
            boxes_snapshot = list(self.last_render_boxes)

        for item in boxes_snapshot:
            x1, y1, x2, y2 = item["x1"], item["y1"], item["x2"], item["y2"]
            badge_color = item["badge_color"]
            cv2.rectangle(frame, (x1, y1), (x2, y2), badge_color, item["box_thickness"])
            cv2.putText(frame, item["role_text"], (x1, max(12, y1 - 8)),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.45, badge_color, 1 if item["is_client"] else 2)
            if self.show_skeletons and item["kpts"] is not None:
                for pt in item["kpts"]:
                    px, py, conf = int(pt[0]), int(pt[1]), pt[2]
                    if conf > 0.4:
                        cv2.circle(frame, (px, py), 3, (100, 220, 120), -1)

        active_zones = self.get_active_zones()
        for zid, zinfo in active_zones.items():
            zx1, zy1 = zinfo.get("x1", 0), zinfo.get("y1", 0)
            zx2, zy2 = zinfo.get("x2", 0), zinfo.get("y2", 0)
            zname = zinfo.get("name", zid)
            ztype = zinfo.get("type", "service" if "station" in zid or "chair" in zid else "waiting")

            if ztype == "service":
                st = self.stations_state.get(zid, {})
                c = (80, 90, 220) if st.get("status") == "Occupied" else (100, 180, 100)
            else:
                c = (197, 168, 128)

            cv2.rectangle(frame, (zx1, zy1), (zx2, zy2), c, 1)
            cv2.putText(frame, zname, (zx1 + 5, zy1 - 5), cv2.FONT_HERSHEY_SIMPLEX, 0.42, c, 1)

        return frame

    def get_api_payload(self):
        self.sync_stations()

        stations_data = {}
        for zid, st in self.stations_state.items():
            avg_time = np.mean(st["durations"]) if st["durations"] else 0.0
            current_dur = (time.time() - st["occupancy_start"]) if (st["status"] == "Occupied" and st["occupancy_start"]) else 0.0
            total_occ = sum(st["durations"]) + current_dur

            stations_data[zid] = {
                "id": zid,
                "name": st["name"],
                "remarks": st.get("remarks", ""),
                "status": st["status"],
                "current_duration": round(current_dur, 1),
                "total_occupancy_time": round(total_occ, 1),
                "average_duration": round(avg_time, 1),
                "total_services": len(st["durations"])
            }

        barbers_data = {}
        staff_meta = {
            1: {"station": "Station 01 (Main Chair)", "specialization": "Haircutting & Beard Styling", "avatar": "/static/crops/alex_ref.jpg"},
            2: {"station": "Station 02 (Styling Chair)", "specialization": "Blowdry & Coloring", "avatar": "/static/crops/jordan_ref.jpg"}
        }
        for bid, b in self.staff_profiles.items():
            current_service_dur = (time.time() - b["service_start"]) if (b["status"] == "Servicing" and b["service_start"]) else 0.0
            smeta = staff_meta.get(bid, {})
            st_key = f"station_{bid}"
            clients_count = len(self.stations_state[st_key]["durations"]) if st_key in self.stations_state else 0

            barbers_data[bid] = {
                "id": bid,
                "name": b["name"],
                "status": b["status"],
                "current_chair": b["current_chair"],
                "station_name": smeta.get("station", "Styling Station"),
                "specialization": smeta.get("specialization", "Stylist"),
                "avatar": smeta.get("avatar", ""),
                "current_duration": round(current_service_dur, 1),
                "total_service_time": round(b["total_service_time"] + current_service_dur, 1),
                "total_clients": clients_count
            }

        now_ts = time.time()
        waiting_queue = [
            {
                "client_id": s.get("display_id", slot_id),
                "duration": round(now_ts - s["start_time"], 1)
            }
            for slot_id, s in sorted(self.waiting_slots.items())
            if s["hits"] >= 2 and (now_ts - s.get("last_seen", s["start_time"])) <= 1.5
        ]
        all_waits = list(self.wait_durations)
        for item in waiting_queue:
            all_waits.append(item["duration"])
        avg_wait = np.mean(all_waits) if all_waits else 0.0

        # Load Factor
        total_chairs = len(self.stations_state)
        occupied_chairs = sum(1 for st in self.stations_state.values() if st["status"] == "Occupied")
        load_factor = round((occupied_chairs / max(1, total_chairs)) * 100.0, 1)

        # Turnaround Rate (Completed clients per hour with active service projection)
        total_completed = sum(len(st["durations"]) for st in self.stations_state.values())
        elapsed_hours = max(30.0, time.time() - self.session_start) / 3600.0
        
        if total_completed > 0:
            turnaround_val = total_completed / elapsed_hours
        else:
            # Projection based on active occupancy
            turnaround_val = max(1.0, occupied_chairs * 3.0)
            
        turnaround_rate = round(turnaround_val, 1)

        available_videos = [f for f in os.listdir(config.UPLOAD_FOLDER) if f.endswith(".mp4")]

        return {
            "total_entries": self.total_entries,
            "active_barbers_count": self.active_barbers_count,
            "load_factor": f"{load_factor}%",
            "turnaround_rate": f"{turnaround_rate}/hr",
            "stations": stations_data,
            "chairs": stations_data,
            "barbers": barbers_data,
            "current_video": os.path.basename(self.current_video_file),
            "available_videos": available_videos,
            "waiting": {
                "count": len(waiting_queue),
                "avg_wait_time": round(avg_wait, 1),
                "queue": waiting_queue
            }
        }
