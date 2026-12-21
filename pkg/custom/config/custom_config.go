package config

type DmmAPIKey struct {
	DmmApiId       string `json:"dmmApiId"`
	DmmAffiliateId string `json:"dmmAffiliateId"`
}

type GoogleAPIKey struct {
	GoogleApiKey         string `json:"googleApiKey"`
	GoogleSearchEngineId string `json:"googleSearchEngineId"`
}

type ThumbnailSchedule struct {
	Enabled         bool `default:"false" json:"enabled"`
	HourInterval    int  `default:"2" json:"hourInterval"`
	UseRange        bool `default:"false" json:"useRange"`
	MinuteStart     int  `default:"0" json:"minuteStart"`
	HourStart       int  `default:"0" json:"hourStart"`
	HourEnd         int  `default:"23" json:"hourEnd"`
	RunAtStartDelay int  `default:"0" json:"runAtStartDelay"`
}

type ThumbnailParams struct {
	Start    int    `default:"15" json:"start"`
	Interval int    `default:"15" json:"interval"`
	Resolution    int    `default:"200" json:"resolution"`
	UseCUDAEncode	bool `default:"true" json:"useCUDAEncode"`
}

type ActorRatingWeights struct {
	Face       int `default:"20" json:"face"`
	Style      int `default:"20" json:"style"`
	Bust       int `default:"15" json:"bust"`
	Vibe       int `default:"15" json:"vibe"`
	Preference int `default:"15" json:"preference"`
	Erotic     int `default:"15" json:"erotic"`
}

type ActorRatingEnabled struct {
	Face       bool `default:"true" json:"face"`
	Style      bool `default:"true" json:"style"`
	Bust       bool `default:"true" json:"bust"`
	Vibe       bool `default:"true" json:"vibe"`
	Preference bool `default:"true" json:"preference"`
	Erotic     bool `default:"true" json:"erotic"`
}

type ServerControl struct {
	ServerName       string `default:"Server" json:"serverName"`
	MacAddress       string `json:"macAddress"`
	BroadcastAddress string `default:"255.255.255.255" json:"broadcastAddress"`
	WolPort          int    `default:"9" json:"wolPort"`
	Host             string `json:"host"`
	StatusPort       int    `default:"0" json:"statusPort"`
}
