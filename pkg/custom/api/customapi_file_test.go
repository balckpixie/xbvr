package api

import (
	"testing"
	"time"
)

func TestDetectDuplicateFileGroups(t *testing.T) {
	t0 := time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)
	t1 := t0.Add(24 * time.Hour)

	items := []DuplicateFileItem{
		// Exact size duplicate: matched vs unmatched -> keep matched, delete unmatched
		{
			ID: 1, Filename: "DSVR-100.mp4", Path: "M:\\video", Type: "video",
			Size: 5_000_000_000, Duration: 3600, VideoWidth: 7680, VideoHeight: 3840, VideoBitRate: 30_000_000,
			SceneID: 10, SceneCode: "DSVR-100", CreatedTime: t0,
		},
		{
			ID: 2, Filename: "DSVR-100(2).mp4", Path: "M:\\video\\_New", Type: "video",
			Size: 5_000_000_000, Duration: 3600, VideoWidth: 7680, VideoHeight: 3840, VideoBitRate: 30_000_000,
			SceneID: 0, CreatedTime: t1,
		},
		// Same DVD code, 8K vs 4K -> keep 8K, delete 4K
		{
			ID: 3, Filename: "SIVR-530_8K.mp4", Path: "M:\\video", Type: "video",
			Size: 9_000_000_000, Duration: 4200, VideoWidth: 7680, VideoHeight: 3840, VideoBitRate: 32_000_000,
			SceneID: 20, SceneCode: "SIVR-530", CreatedTime: t0,
		},
		{
			ID: 4, Filename: "SIVR-530_4K.mp4", Path: "M:\\video\\_New", Type: "video",
			Size: 4_000_000_000, Duration: 4201, VideoWidth: 3840, VideoHeight: 1920, VideoBitRate: 14_000_000,
			SceneID: 20, SceneCode: "SIVR-530", CreatedTime: t1,
		},
		// Part1 vs Part2 of same scene (different durations) -> must NOT be grouped as duplicate
		{
			ID: 5, Filename: "URVRSP-633-1.mp4", Path: "M:\\video", Type: "video",
			Size: 6_000_000_000, Duration: 1800, VideoWidth: 7680, VideoHeight: 3840,
			SceneID: 30, SceneCode: "URVRSP-633", CreatedTime: t0,
		},
		{
			ID: 6, Filename: "URVRSP-633-2.mp4", Path: "M:\\video", Type: "video",
			Size: 6_500_000_000, Duration: 2500, VideoWidth: 7680, VideoHeight: 3840,
			SceneID: 30, SceneCode: "URVRSP-633", CreatedTime: t0,
		},
		// Unrelated scenes with nearly identical size & duration -> must NOT be grouped as duplicate
		{
			ID: 7, Filename: "SIVR-479-3_8k.mp4", Path: "M:\\video", Type: "video",
			Size: 7_390_000_000, Duration: 1822, VideoWidth: 8192, VideoHeight: 4096,
			SceneID: 40, SceneCode: "SIVR-479", CreatedTime: t0,
		},
		{
			ID: 8, Filename: "IPVR-231-3.mp4", Path: "M:\\video", Type: "video",
			Size: 7_380_000_000, Duration: 1821, VideoWidth: 4096, VideoHeight: 2048,
			SceneID: 41, SceneCode: "IPVR-231", CreatedTime: t0,
		},
		{
			ID: 9, Filename: "SIVR-115-A.mp4", Path: "M:\\video", Type: "video",
			Size: 7_230_000_000, Duration: 1821, VideoWidth: 4096, VideoHeight: 2048,
			SceneID: 42, SceneCode: "SIVR-115", CreatedTime: t0,
		},
		{
			ID: 10, Filename: "SIVR-115-B.mp4", Path: "M:\\video", Type: "video",
			Size: 7_310_000_000, Duration: 1841, VideoWidth: 4096, VideoHeight: 2048,
			SceneID: 42, SceneCode: "SIVR-115", CreatedTime: t0,
		},
	}

	res := detectDuplicateFileGroups(items)
	if res.GroupCount != 2 {
		t.Fatalf("expected 2 duplicate groups, got %d", res.GroupCount)
	}
	if res.ReclaimableBytes != 5_000_000_000+4_000_000_000 {
		t.Fatalf("unexpected reclaimable bytes: got %d", res.ReclaimableBytes)
	}

	for _, g := range res.Groups {
		if len(g.Files) != 2 {
			t.Fatalf("expected 2 files per group, got %d", len(g.Files))
		}
		if g.Files[0].SuggestedAction != "keep" || g.Files[1].SuggestedAction != "delete" {
			t.Fatalf("expected keep then delete, got %s and %s", g.Files[0].SuggestedAction, g.Files[1].SuggestedAction)
		}
		if g.Files[0].ID == 1 && g.Files[1].ID != 2 {
			t.Fatalf("expected ID 2 suggested for deletion against ID 1, got ID %d", g.Files[1].ID)
		}
		if g.Files[0].ID == 3 && g.Files[1].ID != 4 {
			t.Fatalf("expected ID 4 (4K) suggested for deletion against ID 3 (8K), got ID %d", g.Files[1].ID)
		}
	}
}

func TestDetectDuplicateFileGroups_DoesNotMergeDifferentSizesWithSamePart(t *testing.T) {
	t0 := time.Date(2026, 10, 8, 0, 18, 0, 0, time.UTC)
	items := []DuplicateFileItem{
		{ID: 1, Filename: "KAVR-527-2_8k.mp4", Path: "M:\\video", Type: "video", Size: 8_060_000_000, Duration: 2025, VideoWidth: 8192, VideoHeight: 4096, VideoBitRate: 31_600_000, SceneID: 527, SceneCode: "KAVR-527", CreatedTime: t0},
		{ID: 2, Filename: "4k2.me@kavr00527_2_8k.mp4", Path: "M:\\video\\_New\\kavr-527", Type: "video", Size: 8_060_000_000, Duration: 2025, VideoWidth: 8192, VideoHeight: 4096, VideoBitRate: 31_600_000, SceneID: 527, SceneCode: "KAVR-527", CreatedTime: t0.Add(4 * 24 * time.Hour)},
		{ID: 3, Filename: "KAVR-527-5_8K.mp4", Path: "M:\\video", Type: "video", Size: 8_060_000_000, Duration: 2025, VideoWidth: 8192, VideoHeight: 4096, VideoBitRate: 31_600_000, SceneID: 527, SceneCode: "KAVR-527", CreatedTime: t0.Add(17 * 24 * time.Hour)},
		{ID: 4, Filename: "KAVR-527-1_8k.mp4", Path: "M:\\video", Type: "video", Size: 6_920_000_000, Duration: 2024, VideoWidth: 8192, VideoHeight: 4096, VideoBitRate: 27_100_000, SceneID: 527, SceneCode: "KAVR-527", CreatedTime: t0},
		{ID: 5, Filename: "4k2.me@kavr00527_1_8k.mp4", Path: "M:\\video\\_New\\kavr-527", Type: "video", Size: 6_920_000_000, Duration: 2024, VideoWidth: 8192, VideoHeight: 4096, VideoBitRate: 27_100_000, SceneID: 527, SceneCode: "KAVR-527", CreatedTime: t0.Add(4 * 24 * time.Hour)},
		{ID: 6, Filename: "KAVR-527-5_8K(2).mp4", Path: "M:\\video", Type: "video", Size: 6_920_000_000, Duration: 2024, VideoWidth: 8192, VideoHeight: 4096, VideoBitRate: 27_100_000, SceneID: 527, SceneCode: "KAVR-527", CreatedTime: t0.Add(17 * 24 * time.Hour)},
	}

	res := detectDuplicateFileGroups(items)
	if res.GroupCount != 2 {
		t.Fatalf("expected 2 separate exact-size groups (8.06GB and 6.92GB), got %d", res.GroupCount)
	}
	for _, g := range res.Groups {
		if g.Reason != "ファイルサイズ完全一致" {
			t.Fatalf("expected reason ファイルサイズ完全一致, got %q", g.Reason)
		}
		if len(g.Files) != 3 {
			t.Fatalf("expected 3 files per group, got %d", len(g.Files))
		}
		baseSize := g.Files[0].Size
		for _, f := range g.Files {
			if f.Size != baseSize {
				t.Fatalf("group %d mixes sizes: %d vs %d", g.GroupID, baseSize, f.Size)
			}
		}
	}
}
