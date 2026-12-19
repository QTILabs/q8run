{{- define "z8run.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "z8run.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{- define "z8run.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{ include "z8run.selectorLabels" . }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{- define "z8run.selectorLabels" -}}
app.kubernetes.io/name: {{ include "z8run.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{- define "z8run.serviceAccountName" -}}
{{- if .Values.serviceAccount.create }}
{{- default (include "z8run.fullname" .) .Values.serviceAccount.name }}
{{- else }}
{{- default "default" .Values.serviceAccount.name }}
{{- end }}
{{- end }}

{{- define "z8run.resonateUrl" -}}
{{- if .Values.config.resonateUrl }}
{{- .Values.config.resonateUrl }}
{{- else if .Values.resonate.enabled }}
{{- printf "http://%s-resonate:8001" (include "z8run.fullname" . | trunc 54 | trimSuffix "-") }}
{{- end }}
{{- end }}

{{- define "z8run.egressAllow" -}}
{{- $hosts := list }}
{{- with .Values.config.egressAllow }}{{ $hosts = append $hosts . }}{{ end }}
{{- with (include "z8run.resonateUrl" .) }}{{ $hosts = append $hosts (urlParse .).hostname }}{{ end }}
{{- with .Values.config.duckleUrl }}{{ $hosts = append $hosts (urlParse .).hostname }}{{ end }}
{{- join "," $hosts }}
{{- end }}

{{- define "z8run.claimName" -}}
{{- default (include "z8run.fullname" .) .Values.persistence.existingClaim }}
{{- end }}
