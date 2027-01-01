from pathlib import Path

import cv2
import numpy as np
import torch
import torch.nn.functional as F
from torch import nn

NUM_CLASSES = 5
LABELS = {
    1: "LEFT",
    2: "RIGHT",
    3: "UP",
    4: "DOWN",
    5: "CENTER",
}

IMG_H = IMG_W = 64
MODEL_PATH = Path(__file__).with_name("model.pt")
# Trained with this person's own recordings. Like them, it stays out of git.
OWN_MODEL_PATH = Path(__file__).parent.parent / "data" / "gaze.pt"


def preprocess_eye_frame(frame: np.ndarray) -> np.ndarray:
    """Prepare a raw eye camera frame: grayscale, histogram equalization, 64x64 resize."""
    if frame is None:
        raise ValueError("preprocess_eye_frame received None")

    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY) if frame.ndim == 3 else frame
    eq = cv2.equalizeHist(gray)
    return cv2.resize(eq, (IMG_W, IMG_H))


class EyeTrackCNN(nn.Module):
    """4-block CNN mapping (B, 1, 64, 64) normalized eye crops to 5 class logits."""

    def __init__(self):
        super().__init__()
        self.conv1 = nn.Conv2d(1, 32, kernel_size=3, padding=1)
        self.bn1 = nn.BatchNorm2d(32)
        self.conv2 = nn.Conv2d(32, 64, kernel_size=3, padding=1)
        self.bn2 = nn.BatchNorm2d(64)
        self.conv3 = nn.Conv2d(64, 128, kernel_size=3, padding=1)
        self.bn3 = nn.BatchNorm2d(128)
        self.conv4 = nn.Conv2d(128, 128, kernel_size=3, padding=1)
        self.bn4 = nn.BatchNorm2d(128)

        self.pool = nn.MaxPool2d(2, 2)
        self.drop = nn.Dropout(0.4)
        self.fc1 = nn.Linear(128 * 4 * 4, 256)
        self.fc2 = nn.Linear(256, NUM_CLASSES)

    def features(self, x: torch.Tensor) -> torch.Tensor:
        x = self.pool(F.relu(self.bn1(self.conv1(x))))
        x = self.pool(F.relu(self.bn2(self.conv2(x))))
        x = self.pool(F.relu(self.bn3(self.conv3(x))))
        x = self.pool(F.relu(self.bn4(self.conv4(x))))
        return x.flatten(1)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.classify(self.features(x))

    def classify(self, x: torch.Tensor) -> torch.Tensor:
        x = self.drop(F.relu(self.fc1(x)))
        return self.fc2(x)


def load_model() -> EyeTrackCNN:
    path = OWN_MODEL_PATH if OWN_MODEL_PATH.exists() else MODEL_PATH
    model = EyeTrackCNN()
    model.load_state_dict(torch.load(path, map_location="cpu", weights_only=True))
    return model.eval()


def features(model: EyeTrackCNN, picture: np.ndarray) -> np.ndarray:
    gray = preprocess_eye_frame(picture)
    batch = torch.from_numpy(gray).float().div(255.0).view(1, 1, IMG_H, IMG_W)
    with torch.inference_mode():
        return model.features(batch)[0].numpy()


def predict(model: EyeTrackCNN, picture: np.ndarray) -> tuple[int, float]:
    """Return the gaze label (1 to 5, see LABELS) and its probability for one camera picture."""
    return predict_features(model, features(model, picture))


def predict_features(model, vector):
    with torch.inference_mode():
        probs = F.softmax(model.classify(torch.from_numpy(vector)), dim=0)
    best = int(probs.argmax())
    return best + 1, float(probs[best])
