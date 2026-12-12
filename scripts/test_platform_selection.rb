# Run with ruby scripts/test_platform_selection.rb from the repository root.
require 'yaml'
require 'json'
require 'tempfile'

workflow = YAML.load_file('.github/workflows/all_stages_icd_tests.yml')
# YAML 1.1 parses the key "on" as true.
input = (workflow['on'] || workflow[true]).fetch('workflow_dispatch').fetch('inputs').fetch('platforms')
raise 'Expected an all-platform dropdown' unless input['type'] == 'choice' && input['default'] == 'all'

platforms = JSON.parse(File.read('.github/icd_platforms.json'))
raise 'Dropdown differs from platform list' unless input['options'] == ['all'] + platforms.map { |p| p['os_version'] }

args = workflow.fetch('jobs').fetch('icd').fetch('with')
raise 'Selection is not forwarded' unless args['platforms'] == '${{ inputs.platforms }}'
stages = Dir['ICD_test_stages/*.tests'].sort.map { |path| File.basename(path, '.tests') }

input['options'].each do |choice|
  Tempfile.create('github_output') do |file|
    env = { 'PLATFORMS' => choice, 'STAGES' => args.fetch('stages'), 'GITHUB_OUTPUT' => file.path, 'GITHUB_STEP_SUMMARY' => nil }
    raise choice unless system(env, 'bash', '.github/scripts/plan_icd_run.sh', out: File::NULL)
    plan = file.readlines.map { |line| line.split('=', 2) }.to_h
    raise choice unless JSON.parse(plan.fetch('stages')) == stages
    expected = platforms.select { |p| choice == 'all' || p['os_version'] == choice }
    raise choice unless JSON.parse(plan.fetch('platforms')) == expected
  end
end
puts "Verified #{input['options'].size} choices across #{stages.size} stages"
