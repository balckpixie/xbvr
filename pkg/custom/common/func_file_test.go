package common

import "testing"

func TestBuildSceneIDFilename(t *testing.T) {
	tests := []struct {
		sceneID  string
		filename string
		want     string
	}{
		{"SIVR-530", "489155.com@SIVR-530.PART1_8K.mp4", "SIVR-530-1.mp4"},
		{"URVRSP-633", "489155.com@URVRSP-633.PART3_8K.mp4", "URVRSP-633-3.mp4"},
		{"URVRSP-633", "489155.com@URVRSP-633.PART2_8K.mp4", "URVRSP-633-2.mp4"},
		{"URVRSP-633", "489155.com@URVRSP-633.PART1_8K.mp4", "URVRSP-633-1.mp4"},
		{"JUVR-208", "4k2.com@juvr00208_3_8k.mp4", "JUVR-208-3.mp4"},
		{"IPVR-001", "IPVR-001-1.mp4", "IPVR-001-1.mp4"},
		{"DSVR-1786", "DSVR-1786_FISHEYE190_8K.mp4", "DSVR-1786_FISHEYE190.mp4"},
		{"SIVR-530", "SIVR-530.mp4", "SIVR-530.mp4"},
		{"SIVR-530", "SIVR-530_8K.mp4", "SIVR-530.mp4"},
		{"SIVR-530", "SIVR-530_CD02_60fps.mp4", "SIVR-530-2.mp4"},
	}

	for _, tc := range tests {
		got := BuildSceneIDFilename(tc.sceneID, tc.filename)
		if got != tc.want {
			t.Errorf("BuildSceneIDFilename(%q, %q) = %q, want %q", tc.sceneID, tc.filename, got, tc.want)
		}
	}
}
