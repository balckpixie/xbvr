package models

import (
	"encoding/json"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/avast/retry-go/v4"
	"github.com/jinzhu/gorm"
	"github.com/markphelps/optional"

	// Custom Black
	shared "github.com/xbapps/xbvr/pkg/custom/shared"
	// Custom END
)

type Actor struct {
	ID        uint      `gorm:"primary_key" json:"id" xbvrbackup:"-"`
	CreatedAt time.Time `json:"-" xbvrbackup:"-"`
	UpdatedAt time.Time `json:"-" xbvrbackup:"-"`

	Name   string  `gorm:"unique_index" json:"name" xbvrbackup:"name"`
	Scenes []Scene `gorm:"many2many:scene_cast;" json:"scenes" xbvrbackup:"-"`
	Count  int     `json:"count" xbvrbackup:"-"`

	AvailCount int `json:"avail_count" xbvrbackup:"-"`

	ImageUrl   string  `json:"image_url" xbvrbackup:"image_url"`
	ImageArr   string  `json:"image_arr" sql:"type:text;" xbvrbackup:"image_arr"`
	StarRating float64 `json:"star_rating" xbvrbackup:"star_rating"`
	Favourite  bool    `json:"favourite" gorm:"default:false" xbvrbackup:"favourite"`
	Watchlist  bool    `json:"watchlist" gorm:"default:false" xbvrbackup:"watchlist"`

	BirthDate   time.Time `json:"birth_date" xbvrbackup:"birth_date"`
	Nationality string    `json:"nationality" xbvrbackup:"nationality"`
	Ethnicity   string    `json:"ethnicity" xbvrbackup:"ethnicity"`
	EyeColor    string    `json:"eye_color" xbvrbackup:"eyeColor"`
	HairColor   string    `json:"hair_color" xbvrbackup:"hairColor"`
	Height      int       `json:"height" xbvrbackup:"height"`
	Weight      int       `json:"weight" xbvrbackup:"weight"`
	CupSize     string    `json:"cup_size" xbvrbackup:"cup_size"`
	BandSize    int       `json:"band_size" xbvrbackup:"band_size"`
	WaistSize   int       `json:"waist_size" xbvrbackup:"waist_size"`
	HipSize     int       `json:"hip_size" xbvrbackup:"hip_size"`
	BreastType  string    `json:"breast_type" xbvrbackup:"breast_type"`
	StartYear   int       `json:"start_year" xbvrbackup:"start_year"`
	EndYear     int       `json:"end_year" xbvrbackup:"end_year"`
	Tattoos     string    `json:"tattoos" sql:"type:text;"  xbvrbackup:"tattoos"`
	Piercings   string    `json:"piercings" sql:"type:text;" xbvrbackup:"biercings"`

	Biography string `json:"biography" sql:"type:text;" xbvrbackup:"biography"`
	Aliases   string `json:"aliases" gorm:"size:1000"  xbvrbackup:"aliases"`
	Gender    string `json:"gender" xbvrbackup:"gender"`
	URLs      string `json:"urls" sql:"type:text;" xbvrbackup:"urls"`

	SceneRatingAverage string `json:"scene_rating_average" gorm:"-" `
	AkaGroups          []Aka  `gorm:"many2many:actor_akas;" json:"aka_groups" xbvrbackup:"-"`

	// Custom black（データ項目追加）
	FaceImageUrl string  `json:"face_image_url" xbvrbackup:"face_image_url"`
	Furigana     string  `json:"furigana" xbvrbackup:"furigana"`
	RatingFace       float64 `json:"rating_face" xbvrbackup:"rating_face"`
	RatingStyle      float64 `json:"rating_style" xbvrbackup:"rating_style"`
	RatingBust       float64 `json:"rating_bust" xbvrbackup:"rating_bust"`
	RatingVibe       float64 `json:"rating_vibe" xbvrbackup:"rating_vibe"`
	RatingPreference float64 `json:"rating_preference" xbvrbackup:"rating_preference"`
	RatingErotic     float64 `json:"rating_erotic" xbvrbackup:"rating_erotic"`
	GenreTags        string  `json:"genre_tags" sql:"type:text;" xbvrbackup:"genre_tags"`
	// Custom END
}

type RequestActorList struct {
	DlState        optional.String   `json:"dlState"`
	Limit          optional.Int      `json:"limit"`
	Offset         optional.Int      `json:"offset"`
	Lists          []optional.String `json:"lists"`
	Cast           []optional.String `json:"cast"`
	Sites          []optional.String `json:"sites"`
	Tags                []optional.String `json:"tags"`
	SceneTags           []optional.String `json:"scene_tags"`
	SceneTitle          optional.String   `json:"scene_title"`
	SceneID             optional.String   `json:"scene_id"`
	CupSizes            []optional.String `json:"cup_sizes"`
	Attributes     []optional.String `json:"attributes"`
	JumpTo         optional.String   `json:"jumpTo"`
	MinAge         optional.Int      `json:"min_age"`
	MaxAge         optional.Int      `json:"max_age"`
	MinHeight      optional.Int      `json:"min_height"`
	MaxHeight      optional.Int      `json:"max_height"`
	MinWeight      optional.Int      `json:"min_weight"`
	MaxWeight      optional.Int      `json:"max_weight"`
	MinCount       optional.Int      `json:"min_count"`
	MaxCount       optional.Int      `json:"max_count"`
	MinAvail       optional.Int      `json:"min_avail"`
	MaxAvail       optional.Int      `json:"max_avail"`
	MinRating      optional.Float64  `json:"min_rating"`
	MaxRating      optional.Float64  `json:"max_rating"`
	MinSceneRating      optional.Float64  `json:"min_scene_rating"`
	MaxSceneRating      optional.Float64  `json:"max_scene_rating"`
	RatingFilters       map[string][]int  `json:"rating_filters"`
	RatingFilterEnabled map[string]bool   `json:"rating_filter_enabled"`
	Sort                optional.String   `json:"sort"`
}
type ResponseActorList struct {
	Results            int     `json:"results"`
	Actors             []Actor `json:"actors"`
	CountAny           int     `json:"count_any"`
	CountAvailable     int     `json:"count_available"`
	CountDownloaded    int     `json:"count_downloaded"`
	CountNotDownloaded int     `json:"count_not_downloaded"`
	CountHidden        int     `json:"count_hidden"`
	Offset             int     `json:"offset"`
}

type RatingDistributionItem struct {
	Key        string  `json:"key"`
	Buckets    [6]int  `json:"buckets"`
	RatedCount int     `json:"rated_count"`
	Avg        float64 `json:"avg"`
}

type CupDistributionItem struct {
	Cup   string `json:"cup"`
	Count int    `json:"count"`
}

type ResponseActorDistribution struct {
	Total         int                      `json:"total"`
	Ratings       []RatingDistributionItem `json:"ratings"`
	Cups          []CupDistributionItem    `json:"cups"`
	CupSetCount   int                      `json:"cup_set_count"`
	CupUnsetCount int                      `json:"cup_unset_count"`
}

type ActorLink struct {
	Url  string `json:"url"`
	Type string `json:"type"`
}

var cupSizeAlphaRe = regexp.MustCompile(`^[A-Z]+$`)

// NormalizeCupSize normalizes cup size strings (e.g. "DDカップ", "E cup", "dd")
// into standard single-letter cup notation ("E", "F", etc.).
func NormalizeCupSize(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return ""
	}
	var b strings.Builder
	for _, r := range s {
		if r >= 'Ａ' && r <= 'Ｚ' {
			b.WriteRune(r - 'Ａ' + 'A')
		} else if r >= 'ａ' && r <= 'ｚ' {
			b.WriteRune(r - 'ａ' + 'a')
		} else {
			b.WriteRune(r)
		}
	}
	s = strings.ToUpper(b.String())
	s = strings.ReplaceAll(s, "カップ", "")
	s = strings.ReplaceAll(s, "CUPS", "")
	s = strings.ReplaceAll(s, "CUP", "")
	s = strings.TrimSpace(s)
	s = strings.Trim(s, "-_./()[]")
	s = strings.TrimSpace(s)

	if s == "" || s == "NA" || s == "N/A" || s == "NONE" || s == "UNKNOWN" {
		return ""
	}

	switch s {
	case "AA":
		return "A"
	case "DD":
		return "E"
	case "DDD", "EE":
		return "F"
	case "DDDD", "FF":
		return "G"
	case "GG":
		return "H"
	case "HH":
		return "I"
	case "II":
		return "J"
	case "JJ":
		return "K"
	case "KK":
		return "L"
	}

	if cupSizeAlphaRe.MatchString(s) && len(s) <= 2 {
		return s
	}
	return ""
}

func (i *Actor) Save() error {
	i.CupSize = NormalizeCupSize(i.CupSize)
	commonDb, _ := GetCommonDB()

	var err error = retry.Do(
		func() error {
			err := commonDb.Save(&i).Error
			if err != nil {
				return err
			}
			return nil
		},
	)

	if err != nil {
		log.Fatal("Failed to save ", err)
	}

	return nil
}

func (i *Actor) CountActorTags() {
	commonDb, _ := GetCommonDB()

	type CountResults struct {
		ID            int
		Cnt           int
		Existingcnt   int
		IsAvailable   int
		Existingavail int
	}

	var results []CountResults

	commonDb.Model(&Actor{}).
		Select("actors.id, actors.count as existingcnt, count(scenes.id) cnt, coalesce(sum(scenes.is_available), 0) is_available, actors.avail_count as existingavail").
		Group("actors.id").
		Joins("left join scene_cast on scene_cast.actor_id = actors.id").
		Joins("left join scenes on scenes.id=scene_cast.scene_id and scenes.deleted_at is null").
		Scan(&results)

	for i := range results {
		var actor Actor
		if results[i].Cnt != results[i].Existingcnt || results[i].IsAvailable != results[i].Existingavail {
			commonDb.First(&actor, results[i].ID)
			actor.Count = results[i].Cnt
			actor.AvailCount = results[i].IsAvailable
			actor.Save()
		}
	}

	// Custom Black（Scene が存在しない Actor を拾って更新）
	var orphanActors []Actor
	commonDb.Model(&Actor{}).Where("NOT EXISTS (SELECT 1 FROM scene_cast sc JOIN scenes s ON s.id = sc.scene_id AND s.deleted_at IS NULL WHERE sc.actor_id = actors.id)").Find(&orphanActors)
	for _, actor := range orphanActors {
		if actor.Count != 0 || actor.AvailCount != 0 {
			actor.Count = 0
			actor.AvailCount = 0
			actor.Save()
		}
	}
	// Custom END
}
func QueryActorFull(r RequestActorList) ResponseActorList {
	var actors []Actor
	r.Limit = optional.NewInt(100)
	r.Offset = optional.NewInt(0)

	q := QueryActors(r, true)
	actors = q.Actors

	for len(actors) < q.Results {
		r.Offset = optional.NewInt(len(actors))
		q := QueryActors(r, true)
		actors = append(actors, q.Actors...)
	}

	q.Actors = actors
	return q
}

func applyActorListFilters(tx *gorm.DB, r RequestActorList) *gorm.DB {
	for _, i := range r.Lists {
		if i.OrElse("") == "watchlist" {
			tx = tx.Where("actors.watchlist = ?", true)
		}
		if i.OrElse("") == "favourite" {
			tx = tx.Where("actors.favourite = ?", true)
		}
	}

	// handle Attribute selections
	var orAttribute []string
	var andAttribute []string
	combinedWhere := ""
	for idx, attribute := range r.Attributes {
		truefalse := true
		fieldName := attribute.OrElse("")
		erlAlias := "external_reference_links_f" + strconv.Itoa(idx)

		if strings.HasPrefix(fieldName, "!") { // ! prefix indicate NOT filtering
			truefalse = false
			fieldName = fieldName[1:]
		}

		fieldName = strings.TrimPrefix(fieldName, "&") // & prefix indicate must have filtering

		value := ""
		where := ""

		countries := GetCountryList()
		attributes := [][2]string{{"Cup Size ", "cup_size"}, {"Hair Color ", "hair_color"}, {"Eye Color ", "eye_color"}, {"Nationality ", "nationality"}, {"Gender ", "gender"}, {"Ethnicity ", "ethnicity"}, {"Breast Type ", "breast_type"}}
		for _, attribute := range attributes {
			if strings.HasPrefix(fieldName, attribute[0]) {
				value = fieldName[len(attribute[0]):]
				if attribute[0] == "Nationality " {
					for _, c := range countries {
						if c.Name == value {
							value = c.Code
						}
					}
				}
				if truefalse {
					where = attribute[1] + " = '" + value + "'"
				} else {
					where = attribute[1] + " <> '" + value + "'"
				}
			}
		}

		switch fieldName {
		case "In Watchlist":
			if truefalse {
				where = "actors.watchlist = 1"
			} else {
				where = "actors.watchlist = 0"
			}
		case "Is Scripted":
			if truefalse {
				where = "is_scripted = 1"
			} else {
				where = "is_scripted = 0"
			}
		case "Is Favourite":
			if truefalse {
				where = "actors.favourite = 1"
			} else {
				where = "actors.favourite = 0"
			}
		case "Has Rating":
			if truefalse {
				where = "actors.star_rating > 0"
			} else {
				where = "actors.star_rating = 0"
			}
		case "Aka Group":
			if truefalse {
				where = "name like 'aka:%'"
			} else {
				where = "name not like 'aka:%'"
			}
		case "In An Aka Group":
			if truefalse {
				where = "(select count(*) from actor_akas " + " where actor_akas.actor_id = actors.id) > 0"
			} else {
				where = "(select count(*) from actor_akas " + " where actor_akas.actor_id = actors.id) = 0"
			}
		case "Has Image":
			if truefalse {
				where = "image_url is not null and image_url <> ''"
			} else {
				where = "image_url is null or image_url = ''"
			}
		case "Possible Aka":
			// find where the stashdb actor is linked to more than 1 xbv actor
			if truefalse {
				where = "(select count(*) from external_reference_links " + erlAlias + " join external_reference_links " + erlAlias + "_2" + " on " + erlAlias + ".external_id = " + erlAlias + "_2" + ".external_id and " + erlAlias + "_2" + " .internal_db_id <> " + erlAlias + ".internal_db_id  where " + erlAlias + ".internal_db_id = actors.id and " + erlAlias + ".`external_source` = 'stashdb performer') > 0"
			} else {
				where = "(select count(*) from external_reference_links " + erlAlias + " join external_reference_links " + erlAlias + "_2" + " on " + erlAlias + ".external_id = " + erlAlias + "_2" + ".external_id and " + erlAlias + "_2" + " .internal_db_id <> " + erlAlias + ".internal_db_id  where " + erlAlias + ".internal_db_id = actors.id and " + erlAlias + ".`external_source` = 'stashdb performer') = 0"
			}
		case "Has Stashdb Link":
			if truefalse {
				where = "(select count(*) from external_reference_links " + erlAlias + " where " + erlAlias + ".internal_db_id = actors.id and " + erlAlias + ".`external_source` = 'stashdb performer') > 0"
			} else {
				where = "(select count(*) from external_reference_links " + erlAlias + " where " + erlAlias + ".internal_db_id = actors.id and " + erlAlias + ".`external_source` = 'stashdb performer') = 0"
			}
		case "Multiple Stashdb Links":
			// find where actor is link to more than 1 stashdb actor, indicates dups in stashdb
			if truefalse {
				where = "(select count(*) from external_reference_links " + erlAlias + " where " + erlAlias + ".internal_db_id = actors.id and " + erlAlias + ".`external_source` = 'stashdb performer') > 1"
			} else {
				where = "(select count(*) from external_reference_links " + erlAlias + " where " + erlAlias + ".internal_db_id = actors.id and " + erlAlias + ".`external_source` = 'stashdb performer') < 1"
			}
		case "Rating 0", "Rating .5", "Rating 1", "Rating 1.5", "Rating 2", "Rating 2.5", "Rating 3", "Rating 3.5", "Rating 4", "Rating 4.5", "Rating 5":
			if truefalse {
				where = "actors.star_rating = " + fieldName[7:]
			} else {
				where = "actors.star_rating <> " + fieldName[7:]
			}
		case "Has Tattoo":
			if truefalse {
				where = "tattoos not in ('','[]')"
			} else {
				where = "tattoos in ('','[]')"
			}
		case "Has Piercing":
			if truefalse {
				where = "piercings not in ('','[]')"
			} else {
				where = "piercings in ('','[]')"
			}
		case "No Cup Size":
			if truefalse {
				where = "cup_size is null or cup_size = ''"
			} else {
				where = "cup_size is not null and cup_size <> ''"
			}
		}
		switch firstchar := string(attribute.OrElse(" ")[0]); firstchar {
		case "&", "!":
			andAttribute = append(andAttribute, where)
		default:
			orAttribute = append(orAttribute, where)
		}
	}
	if len(orAttribute) > 0 {
		combinedWhere = "(" + strings.Join(orAttribute, " or ") + ")"
	}
	if len(andAttribute) > 0 {
		if combinedWhere == "" {
			combinedWhere = strings.Join(andAttribute, " and ")
		} else {
			combinedWhere = combinedWhere + " and " + strings.Join(andAttribute, " and ")
		}
	}
	tx = tx.Where(combinedWhere)

	var cast []string
	var excludedCast []string
	for _, i := range r.Cast {
		switch firstchar := string(i.OrElse(" ")[0]); firstchar {
		case "!":
			exCast, _ := i.Get()
			excludedCast = append(excludedCast, exCast[1:])
		default:
			cast = append(cast, i.OrElse(""))
		}
	}
	if len(cast) > 0 {
		tx = tx.Where("actors.name IN (?)", cast)
	}
	if len(excludedCast) > 0 {
		tx = tx.Where("actors.name NOT IN (?)", excludedCast)
	}

	if r.MinAge.OrElse(0) > 18 || r.MaxAge.OrElse(100) < 100 {
		startRange := time.Now().AddDate(r.MinAge.OrElse(0)*-1, 0, 0)
		endRange := time.Now().AddDate(r.MaxAge.OrElse(0)*-1, 0, 0)
		tx = tx.Where("actors.birth_date <= ? and actors.birth_date >= ?", startRange, endRange)
	}
	if r.MinHeight.OrElse(120) > 120 {
		tx = tx.Where("actors.height >= ?", r.MinHeight.OrElse(120))
	}
	if r.MaxHeight.OrElse(220) < 220 {
		tx = tx.Where("actors.height <= ?", r.MaxHeight.OrElse(220))
	}
	if r.MinWeight.OrElse(25) > 25 {
		tx = tx.Where("actors.weight >= ?", r.MinWeight.OrElse(25))
	}
	if r.MaxWeight.OrElse(150) < 150 {
		tx = tx.Where("actors.weight <= ?", r.MaxWeight.OrElse(150))
	}
	if r.MinCount.OrElse(0) > 0 {
		tx = tx.Where("actors.`count` >= ?", r.MinCount.OrElse(0))
	}
	if r.MaxCount.OrElse(150) < 150 {
		tx = tx.Where("actors.`count` <= ?", r.MaxCount.OrElse(150))
	}
	if r.MinAvail.OrElse(0) > 0 {
		tx = tx.Where("actors.avail_count >= ?", r.MinAvail.OrElse(0))
	}
	if r.MaxAvail.OrElse(150) < 150 {
		tx = tx.Where("actors.avail_count <= ?", r.MinAvail.OrElse(150))
	}
	if r.MinRating.OrElse(0) > 0 {
		tx = tx.Where("actors.star_rating >= ?", r.MinRating.OrElse(0))
	}
	if r.MaxRating.OrElse(5) < 5 {
		tx = tx.Where("actors.star_rating <= ?", r.MaxRating.OrElse(5))
	}
	if r.MinSceneRating.OrElse(0) > 0 {
		tx = tx.Where("(select AVG(s.star_rating) from scene_cast sc join scenes s on s.id=sc.scene_id where sc.actor_id =actors.id and s.star_rating > 0 and is_hidden=0) >= ?", r.MinSceneRating.OrElse(0))
	}
	if r.MaxSceneRating.OrElse(5) < 5 {
		tx = tx.Where("(select AVG(s.star_rating) from scene_cast sc join scenes s on s.id=sc.scene_id where sc.actor_id =actors.id and s.star_rating > 0 and is_hidden=0) <= ?", r.MaxSceneRating.OrElse(50))
	}
	if len(r.RatingFilters) > 0 {
		ratingExprs := map[string]string{
			"star_rating":       "IFNULL(actors.star_rating, 0)",
			"scene_rating":      "IFNULL((select AVG(s.star_rating) from scene_cast sc join scenes s on s.id=sc.scene_id where sc.actor_id = actors.id and s.star_rating > 0 and s.is_hidden = 0 and s.deleted_at is null), 0)",
			"rating_face":       "IFNULL(actors.rating_face, 0)",
			"rating_bust":       "IFNULL(actors.rating_bust, 0)",
			"rating_style":      "IFNULL(actors.rating_style, 0)",
			"rating_vibe":       "IFNULL(actors.rating_vibe, 0)",
			"rating_erotic":     "IFNULL(actors.rating_erotic, 0)",
			"rating_preference": "IFNULL(actors.rating_preference, 0)",
		}
		for key, vals := range r.RatingFilters {
			if r.RatingFilterEnabled != nil {
				if enabled, exists := r.RatingFilterEnabled[key]; exists && !enabled {
					continue
				}
			}
			expr, ok := ratingExprs[key]
			if !ok {
				continue
			}
			selected := make(map[int]bool)
			for _, v := range vals {
				if v >= 0 && v <= 5 {
					selected[v] = true
				}
			}
			if len(selected) == 6 {
				continue
			}
			if len(selected) == 0 {
				tx = tx.Where("1 = 0")
				continue
			}
			var clauses []string
			for v := 0; v <= 5; v++ {
				if !selected[v] {
					continue
				}
				switch v {
				case 0:
					clauses = append(clauses, "("+expr+" <= 0)")
				case 1:
					clauses = append(clauses, "("+expr+" > 0 AND "+expr+" < 2)")
				case 2:
					clauses = append(clauses, "("+expr+" >= 2 AND "+expr+" < 3)")
				case 3:
					clauses = append(clauses, "("+expr+" >= 3 AND "+expr+" < 4)")
				case 4:
					clauses = append(clauses, "("+expr+" >= 4 AND "+expr+" < 5)")
				case 5:
					clauses = append(clauses, "("+expr+" = 5)")
				}
			}
			if len(clauses) > 0 {
				tx = tx.Where("(" + strings.Join(clauses, " OR ") + ")")
			}
		}
	}
	var sites []string
	var mustHaveSites []string
	var excludedSites []string
	for _, i := range r.Sites {
		switch firstchar := string(i.OrElse(" ")[0]); firstchar {
		case "&":
			inclSite, _ := i.Get()
			mustHaveSites = append(mustHaveSites, inclSite[1:])
		case "!":
			exSite, _ := i.Get()
			excludedSites = append(excludedSites, exSite[1:])
		default:
			sites = append(sites, i.OrElse(""))
		}
	}
	if len(sites) > 0 {
		tx = tx.Where("(select count(*) from scene_cast sc join scenes s on s.id=sc.scene_id join sites on sites.id = s.scraper_id where sc.actor_id=actors.id and sites.name IN (?)) > 0", sites)
	}
	for idx, musthave := range mustHaveSites {
		scAlias := "sc_i" + strconv.Itoa(idx)
		sceneAlias := "s_i" + strconv.Itoa(idx)
		siteAlias := "st_i" + strconv.Itoa(idx)
		tx = tx.
			Joins("join scene_cast "+scAlias+" on "+scAlias+".actor_id=actors.id").
			Joins("join scenes "+sceneAlias+" on "+sceneAlias+".id="+scAlias+".scene_id").
			Joins("join sites "+siteAlias+" on "+siteAlias+".id="+sceneAlias+".scraper_id and "+siteAlias+".name = ?", musthave)
	}
	if len(excludedSites) > 0 {
		tx = tx.Where("(select count(*) from scene_cast sc join scenes s on s.id=sc.scene_id join sites on sites.id = s.scraper_id where sc.actor_id=actors.id and sites.name IN (?)) = 0", excludedSites)
	}

	// Custom Black（女優ジャンルタグ検索）
	bustTypeTags := []string{"爆乳", "美乳", "やわ乳", "乳首", "美乳輪"}
	for _, t := range r.Tags {
		tag := strings.TrimSpace(t.OrElse(""))
		if tag == "" {
			continue
		}
		if tag == "__UNSET_BUST__" {
			var notLikeClauses []string
			var args []interface{}
			for _, bt := range bustTypeTags {
				notLikeClauses = append(notLikeClauses, "actors.genre_tags NOT LIKE ?")
				args = append(args, "%\""+bt+"\"%")
			}
			tx = tx.Where("(actors.genre_tags IS NULL OR TRIM(actors.genre_tags) = '' OR ("+strings.Join(notLikeClauses, " AND ")+"))", args...)
			continue
		}
		if strings.HasPrefix(tag, "!") {
			exTag := strings.TrimPrefix(tag, "!")
			tx = tx.Where("(actors.genre_tags IS NULL OR actors.genre_tags NOT LIKE ?)", "%\""+exTag+"\"%")
		} else {
			inTag := strings.TrimPrefix(tag, "&")
			tx = tx.Where("actors.genre_tags LIKE ?", "%\""+inTag+"\"%")
		}
	}
	// Custom END

	// Custom Black（作品ジャンルタグ検索）
	for _, t := range r.SceneTags {
		tag := strings.TrimSpace(t.OrElse(""))
		if tag == "" {
			continue
		}
		if strings.HasPrefix(tag, "!") {
			exTag := strings.TrimPrefix(tag, "!")
			tx = tx.Where("NOT EXISTS (SELECT 1 FROM scene_cast sc JOIN scenes s ON s.id = sc.scene_id WHERE sc.actor_id = actors.id AND s.deleted_at IS NULL AND s.genre_tags LIKE ?)", "%\""+exTag+"\"%")
		} else {
			inTag := strings.TrimPrefix(tag, "&")
			tx = tx.Where("EXISTS (SELECT 1 FROM scene_cast sc JOIN scenes s ON s.id = sc.scene_id WHERE sc.actor_id = actors.id AND s.deleted_at IS NULL AND s.genre_tags LIKE ?)", "%\""+inTag+"\"%")
		}
	}
	if sceneTitle := strings.TrimSpace(r.SceneTitle.OrElse("")); sceneTitle != "" {
		tx = tx.Where("EXISTS (SELECT 1 FROM scene_cast sc JOIN scenes s ON s.id = sc.scene_id WHERE sc.actor_id = actors.id AND s.deleted_at IS NULL AND LOWER(s.title) LIKE ?)", "%"+strings.ToLower(sceneTitle)+"%")
	}
	if sceneID := strings.TrimSpace(r.SceneID.OrElse("")); sceneID != "" {
		tx = tx.Where("EXISTS (SELECT 1 FROM scene_cast sc JOIN scenes s ON s.id = sc.scene_id WHERE sc.actor_id = actors.id AND s.deleted_at IS NULL AND LOWER(s.scene_id) LIKE ?)", "%"+strings.ToLower(sceneID)+"%")
	}
	// Custom END

	// Custom Black（カップサイズ複数選択フィルタ）
	var cupSizes []string
	includeUnsetCup := false
	for _, c := range r.CupSizes {
		cup := strings.ToUpper(strings.TrimSpace(c.OrElse("")))
		if cup == "__UNSET__" {
			includeUnsetCup = true
		} else if cup != "" {
			cupSizes = append(cupSizes, cup)
		}
	}
	if includeUnsetCup && len(cupSizes) > 0 {
		tx = tx.Where("(actors.cup_size IS NULL OR TRIM(actors.cup_size) = '' OR UPPER(TRIM(actors.cup_size)) IN (?))", cupSizes)
	} else if includeUnsetCup {
		tx = tx.Where("(actors.cup_size IS NULL OR TRIM(actors.cup_size) = '')")
	} else if len(cupSizes) > 0 {
		tx = tx.Where("UPPER(TRIM(actors.cup_size)) IN (?)", cupSizes)
	}
	// Custom END

	return tx
}

func ratingBucketIndex(val float64) int {
	if val <= 0 {
		return 0
	}
	if val < 2 {
		return 1
	}
	if val < 3 {
		return 2
	}
	if val < 4 {
		return 3
	}
	if val < 5 {
		return 4
	}
	return 5
}

func QueryActorDistribution(r RequestActorList) ResponseActorDistribution {
	commonDb, _ := GetCommonDB()

	type distRow struct {
		CupSize          string  `gorm:"column:cup_size"`
		StarRating       float64 `gorm:"column:star_rating"`
		SceneRating      float64 `gorm:"column:scene_rating"`
		RatingFace       float64 `gorm:"column:rating_face"`
		RatingBust       float64 `gorm:"column:rating_bust"`
		RatingStyle      float64 `gorm:"column:rating_style"`
		RatingVibe       float64 `gorm:"column:rating_vibe"`
		RatingErotic     float64 `gorm:"column:rating_erotic"`
		RatingPreference float64 `gorm:"column:rating_preference"`
	}

	tx := commonDb.Table("actors")
	tx = applyActorListFilters(tx, r)

	var rows []distRow
	tx.Select(`
		IFNULL(actors.cup_size, '') AS cup_size,
		IFNULL(actors.star_rating, 0) AS star_rating,
		IFNULL((SELECT AVG(s.star_rating) FROM scene_cast sc JOIN scenes s ON s.id = sc.scene_id WHERE sc.actor_id = actors.id AND s.star_rating > 0 AND s.is_hidden = 0 AND s.deleted_at IS NULL), 0) AS scene_rating,
		IFNULL(actors.rating_face, 0) AS rating_face,
		IFNULL(actors.rating_bust, 0) AS rating_bust,
		IFNULL(actors.rating_style, 0) AS rating_style,
		IFNULL(actors.rating_vibe, 0) AS rating_vibe,
		IFNULL(actors.rating_erotic, 0) AS rating_erotic,
		IFNULL(actors.rating_preference, 0) AS rating_preference
	`).Scan(&rows)

	ratingKeys := []string{
		"star_rating",
		"scene_rating",
		"rating_face",
		"rating_bust",
		"rating_style",
		"rating_vibe",
		"rating_erotic",
		"rating_preference",
	}
	items := make([]RatingDistributionItem, len(ratingKeys))
	sums := make([]float64, len(ratingKeys))
	for i, k := range ratingKeys {
		items[i] = RatingDistributionItem{Key: k}
	}

	cupCounts := make(map[string]int)
	cupSetCount := 0
	cupUnsetCount := 0

	for _, row := range rows {
		vals := [8]float64{
			row.StarRating,
			row.SceneRating,
			row.RatingFace,
			row.RatingBust,
			row.RatingStyle,
			row.RatingVibe,
			row.RatingErotic,
			row.RatingPreference,
		}
		for i, v := range vals {
			b := ratingBucketIndex(v)
			items[i].Buckets[b]++
			if b > 0 {
				items[i].RatedCount++
				sums[i] += v
			}
		}

		cup := strings.ToUpper(strings.TrimSpace(row.CupSize))
		if cup == "" {
			cupUnsetCount++
		} else {
			cupSetCount++
			cupCounts[cup]++
		}
	}

	for i := range items {
		if items[i].RatedCount > 0 {
			items[i].Avg = math.Round((sums[i]/float64(items[i].RatedCount))*100) / 100
		}
	}

	cupNames := make([]string, 0, len(cupCounts))
	for k := range cupCounts {
		cupNames = append(cupNames, k)
	}
	sort.Slice(cupNames, func(i, j int) bool {
		if len(cupNames[i]) != len(cupNames[j]) {
			return len(cupNames[i]) < len(cupNames[j])
		}
		return cupNames[i] < cupNames[j]
	})

	cups := make([]CupDistributionItem, 0, len(cupNames)+1)
	for _, c := range cupNames {
		cups = append(cups, CupDistributionItem{Cup: c, Count: cupCounts[c]})
	}
	if cupUnsetCount > 0 {
		cups = append(cups, CupDistributionItem{Cup: "__UNSET__", Count: cupUnsetCount})
	}

	return ResponseActorDistribution{
		Total:         len(rows),
		Ratings:       items,
		Cups:          cups,
		CupSetCount:   cupSetCount,
		CupUnsetCount: cupUnsetCount,
	}
}

func QueryActors(r RequestActorList, enablePreload bool) ResponseActorList {
	limit := r.Limit.OrElse(100)
	offset := r.Offset.OrElse(0)

	commonDb, _ := GetCommonDB()

	var actors []Actor
	tx := commonDb.Model(&actors)
	tx = applyActorListFilters(tx, r)

	var out ResponseActorList

	castType := "REAL"
	if dbConn.Driver == "mysql" {
		castType = "DECIMAL(10,2)"
	}

	switch r.Sort.OrElse("") {
	//Custom black（フリガナソートを追加）
	case "furigana_asc":
		tx = tx.Order("CASE WHEN furigana IS NULL OR TRIM(furigana) = '' THEN 1 ELSE 0 END,  furigana ASC")
	case "furigana_desc":
		tx = tx.Order("CASE WHEN furigana IS NULL OR TRIM(furigana) = '' THEN 1 ELSE 0 END,  furigana DESC")
	// Custom END
	case "name_asc":
		tx = tx.Order("name asc")
	case "name_desc":
		tx = tx.Order("name desc")
	case "rating_desc":
		tx = tx.
			Order("CAST(IFNULL(actors.star_rating, 0) AS " + castType + ") desc, actors.avail_count desc, actors.`count` desc")
	case "rating_asc":
		tx = tx.
			Where("CAST(IFNULL(actors.star_rating, 0) AS " + castType + ") > 0").
			Order("CAST(IFNULL(actors.star_rating, 0) AS " + castType + ") asc")
	case "rating_face_desc":
		tx = tx.
			Order("CAST(IFNULL(actors.rating_face, 0) AS " + castType + ") desc, CAST(IFNULL(actors.star_rating, 0) AS " + castType + ") desc, actors.avail_count desc, actors.`count` desc")
	case "rating_bust_desc":
		tx = tx.
			Order("CAST(IFNULL(actors.rating_bust, 0) AS " + castType + ") desc, CAST(IFNULL(actors.star_rating, 0) AS " + castType + ") desc, actors.avail_count desc, actors.`count` desc")
	case "rating_style_desc":
		tx = tx.
			Order("CAST(IFNULL(actors.rating_style, 0) AS " + castType + ") desc, CAST(IFNULL(actors.star_rating, 0) AS " + castType + ") desc, actors.avail_count desc, actors.`count` desc")
	case "rating_vibe_desc":
		tx = tx.
			Order("CAST(IFNULL(actors.rating_vibe, 0) AS " + castType + ") desc, CAST(IFNULL(actors.star_rating, 0) AS " + castType + ") desc, actors.avail_count desc, actors.`count` desc")
	case "rating_preference_desc":
		tx = tx.
			Order("CAST(IFNULL(actors.rating_preference, 0) AS " + castType + ") desc, CAST(IFNULL(actors.star_rating, 0) AS " + castType + ") desc, actors.avail_count desc, actors.`count` desc")
	case "rating_erotic_desc":
		tx = tx.
			Order("CAST(IFNULL(actors.rating_erotic, 0) AS " + castType + ") desc, CAST(IFNULL(actors.star_rating, 0) AS " + castType + ") desc, actors.avail_count desc, actors.`count` desc")
	case "scene_rating_desc":
		tx = tx.
			Order("(select AVG(s.star_rating) from scene_cast sc join scenes s on s.id=sc.scene_id where sc.actor_id =actors.id and s.star_rating > 0  and is_hidden=0) desc, (select count(*) from scene_cast sc join scenes s on s.id=sc.scene_id where sc.actor_id =actors.id and s.star_rating > 0 and is_hidden=0) desc, (select count(*) from scene_cast sc join scenes s on s.id=sc.scene_id where sc.actor_id =actors.id) desc")
	case "scene_release_desc":
		tx = tx.
			Order("IFNULL((select max(s.release_date) from scene_cast sc join scenes s on s.id=sc.scene_id where sc.actor_id =actors.id),'1970-01-01') DESC, actors.avail_count desc, actors.`count` desc")
	case "scene_added_desc":
		tx = tx.
			Order("IFNULL((select max(s.created_at) from scene_cast sc join scenes s on s.id=sc.scene_id where sc.actor_id =actors.id),'1970-01-01') DESC, actors.avail_count desc, actors.`count` desc")
	case "file_added_desc":
		tx = tx.
			Order("IFNULL((select max(s.added_date) from scene_cast sc join scenes s on s.id=sc.scene_id where sc.actor_id =actors.id),'1970-01-01') DESC, actors.avail_count desc, actors.`count` desc")
	case "birthday_desc":
		tx = tx.Order("birth_date desc")
	case "birthday_asc":
		tx = tx.Order("birth_date asc")
	case "added_desc":
		tx = tx.Order("created_at desc")
	case "added_asc":
		tx = tx.Order("created_at asc")
	case "modified_desc":
		tx = tx.Order("updated_at desc")
	case "modified_asc":
		tx = tx.Order("updated_at asc")
	case "random":
		if dbConn.Driver == "mysql" {
			tx = tx.Order("rand()")
		} else {
			tx = tx.Order("random()")
		}
	case "scene_count_desc":
		tx = tx.
			Order("actors.`count` desc, actors.name")
	case "scene_available_desc":
		tx = tx.
			Order("actors.`avail_count` desc, actors.name")
	default:
		tx = tx.Order("name asc")
	}

	tx.Group("actors.id").
		Count(&out.Results)

	tx = tx.Preload("Scenes", func(db *gorm.DB) *gorm.DB {
		return db.Order("release_date DESC").Where("is_hidden = 0")
	})

	if r.JumpTo.OrElse("") != "" {
		cnt := 0
		
		// Custom Black（フリガナソート時のページネーション処理を追加）
		switch r.Sort.OrElse("") {
		case "furigana_asc", "furigana_desc":
			txList := tx.Select(`distinct actors.name, actors.furigana`)
			txList.Find(&out.Actors)
			for idx, actor := range out.Actors {
				if actor.Furigana != "" {
					count := utf8.RuneCountInString(r.JumpTo.OrElse(""))
					firstChar, err := shared.GetFirstCharsFromJSON(actor.Furigana, count)
					if err != nil {

					} else {
						if actor.Furigana != "" {
							if string(firstChar) >= r.JumpTo.OrElse("") {
								break
							}
						}
					}
				}
				cnt = idx
			}
			offset = offset + cnt + 1
		default:
			txList := tx.Select(`distinct actors.name`)
			txList.Find(&out.Actors)
			for idx, actor := range out.Actors {
				if strings.ToLower(actor.Name) >= strings.ToLower(r.JumpTo.OrElse("")) {
					break
				}
				cnt = idx
			}
			offset = (cnt / limit) * limit
		}
		// Custom END
	}
	out.Offset = offset

	tx = tx.Select(`distinct actors.*, 
	(select AVG(s.star_rating) scene_avg from scene_cast sc join scenes s on s.id=sc.scene_id where sc.actor_id =actors.id and s.star_rating > 0 and is_hidden=0) as scene_rating_average	
	`)

	tx.Limit(limit).
		Offset(offset).
		Find(&out.Actors)

	return out
}

func (o *Actor) GetIfExist(id string) error {
	commonDb, _ := GetCommonDB()

	return commonDb.
		Preload("Scenes", func(db *gorm.DB) *gorm.DB {
			return db.Where("is_hidden = 0")
		}).
		Where(&Actor{Name: id}).First(o).Error
}

func (o *Actor) GetIfExistByPK(id uint) error {
	commonDb, _ := GetCommonDB()

	return commonDb.
		Preload("Scenes", func(db *gorm.DB) *gorm.DB {
			return db.Where("is_hidden = 0")
		}).
		Where(&Actor{ID: id}).First(o).Error
}

func (o *Actor) GetIfExistByPKWithSceneAvg(id uint) error {
	commonDb, _ := GetCommonDB()

	tx := commonDb.Model(&Actor{})
	tx = tx.Select(`actors.*, 
	(select AVG(s.star_rating) scene_avg from scene_cast sc join scenes s on s.id=sc.scene_id where sc.actor_id =actors.id and s.star_rating > 0 and is_hidden=0) as scene_rating_average`)

	return tx.
		Preload("Scenes", func(db *gorm.DB) *gorm.DB {
			return db.Order("release_date DESC").Where("is_hidden = 0")
		}).
		Where(&Actor{ID: id}).First(o).Error
}

func (i *Actor) AddToImageArray(newValue string) bool {
	var array []string
	if newValue == "" {
		return false
	}
	newValue = strings.TrimSuffix(newValue, "/")
	if i.ImageArr == "" {
		i.ImageArr = "[]"
	}

	json.Unmarshal([]byte(i.ImageArr), &array)
	for idx, item := range array {
		if strings.EqualFold(item, newValue) {
			// if we are adding an image that is the main actor image, put it at the begining
			if strings.EqualFold(newValue, i.ImageUrl) && idx > 0 {
				array = append(array[:idx], array[idx+1:]...)
				array = append([]string{item}, array...)
				jsonString, _ := json.Marshal(array)
				i.ImageArr = string(jsonString)
			}
			return false
		}
	}
	if newValue == i.ImageUrl {
		array = append([]string{newValue}, array...)
	} else {
		array = append(array, newValue)
	}
	jsonString, _ := json.Marshal(array)
	i.ImageArr = string(jsonString)
	return true
}
func (i *Actor) AddToActorUrlArray(newValue ActorLink) bool {
	if newValue.Url == "" {
		return false
	}
	newValue.Url = strings.TrimSuffix(newValue.Url, "/")
	var array []ActorLink
	if i.URLs == "" {
		i.URLs = "[]"
	}
	json.Unmarshal([]byte(i.URLs), &array)
	for _, item := range array {
		if strings.EqualFold(item.Url, newValue.Url) {
			return false
		}
	}
	array = append(array, newValue)
	jsonString, _ := json.Marshal(array)
	i.URLs = string(jsonString)
	return true
}
func (i *Actor) AddToTattoos(newValue string) bool {
	updated := false
	if newValue != "" {
		i.Tattoos, updated = addToStringArray(i.Tattoos, newValue)
	}
	return updated
}
func (i *Actor) AddToPiercings(newValue string) bool {
	updated := false
	if newValue != "" {
		i.Piercings, updated = addToStringArray(i.Piercings, newValue)
	}
	return updated
}
func (i *Actor) AddToAliases(newValue string) bool {
	updated := false
	if newValue != "" {
		i.Aliases, updated = addToStringArray(i.Aliases, newValue)
	}
	return updated
}
func addToStringArray(inputArray string, newValue string) (string, bool) {
	var array []string
	if inputArray == "" {
		inputArray = "[]"
	}
	json.Unmarshal([]byte(inputArray), &array)
	for _, item := range array {
		if strings.EqualFold(item, newValue) {
			return inputArray, false
		}
	}
	array = append(array, newValue)
	jsonString, _ := json.Marshal(array)
	return string(jsonString), true
}

func (a *Actor) CheckForSetImage() bool {
	// check if the field was deleted by the user,
	commonDb, _ := GetCommonDB()
	var action ActionActor
	commonDb.Where("source = 'edit_actor' and actor_id = ? and changed_column = 'image_url' and action_type = 'setimage'", a.ID).Order("ID desc").First(&action)
	return action.ID != 0
}

func (a *Actor) CheckForUserDeletes(fieldName string, newValue string) bool {
	// check if the field was deleted by the user,
	commonDb, _ := GetCommonDB()
	var action ActionActor
	commonDb.Where("source = 'edit_actor' and actor_id = ? and changed_column = ? and new_value = ?", a.ID, fieldName, newValue).Order("ID desc").First(&action)
	if action.ID != 0 && action.ActionType == "delete" {
		return true
	}
	return false
}
